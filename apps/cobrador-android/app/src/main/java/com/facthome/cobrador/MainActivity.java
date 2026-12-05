package com.facthome.cobrador;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.DhcpInfo;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.Bundle;
import android.util.Base64;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebResourceRequest;
import android.widget.FrameLayout;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

/**
 * FactHome Cobrador: la ruta de cobro del día en el celular. La pantalla (cobrador.html) viaja dentro de la app, así que abre y
 * funciona sin internet; lo que se cobra o se visita se guarda en el teléfono y se envía al servidor cuando hay conexión.
 * Esta clase solo presta lo que la pantalla no puede hacer sola: hablar con el servidor (sin las restricciones del navegador),
 * encontrarlo en la red Wi-Fi y abrir WhatsApp, el teléfono o el mapa.
 */
public class MainActivity extends Activity {
    private static final int PUERTO = 3000;
    private static final int PUERTO_AVISO = 41234;
    private WebView web;
    private SharedPreferences prefs;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        prefs = getSharedPreferences("cobrador", MODE_PRIVATE);
        FrameLayout raiz = new FrameLayout(this);
        web = new WebView(this);
        raiz.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(raiz);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);   // aquí se guarda la ruta y los cobros pendientes
        s.setAllowFileAccess(true);     // la pantalla se abre desde los archivos de la app (file:///android_asset)
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        s.setBuiltInZoomControls(false);
        web.setWebViewClient(new WebViewClient() {
            // La pantalla no navega a ninguna parte: WhatsApp, teléfono y mapa se abren por el puente
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return true; }
        });
        web.addJavascriptInterface(new Puente(), "Nativo");
        web.loadUrl("file:///android_asset/cobrador.html");
    }

    // ---------- Lo que la pantalla puede pedirle a la app ----------

    private class Puente {
        /** Dirección del servidor guardada ("" si todavía no hay). */
        @JavascriptInterface public String servidor() { return prefs.getString("servidor", ""); }

        /** Guarda la dirección que escribió la persona (192.168.1.10, o https://… si entra por internet). Devuelve la dirección normalizada o "". */
        @JavascriptInterface public String guardarServidor(String texto) {
            String n = normalizar(texto);
            if (n != null) prefs.edit().putString("servidor", n).apply();
            return n == null ? "" : n;
        }

        /** Petición al servidor. La respuesta vuelve a la pantalla en window.__http(id, estado, cuerpoBase64); estado 0 = sin conexión. */
        @JavascriptInterface public void http(final String id, final String metodo, final String ruta, final String cuerpo, final String token) {
            new Thread(() -> {
                int estado = 0; String texto = "";
                String base = prefs.getString("servidor", "");
                if (!base.isEmpty()) {
                    try {
                        HttpURLConnection c = (HttpURLConnection) new URL(base + ruta).openConnection();
                        c.setConnectTimeout(8000); c.setReadTimeout(15000);
                        c.setRequestMethod(metodo);
                        c.setRequestProperty("Accept", "application/json");
                        if (token != null && !token.isEmpty()) c.setRequestProperty("Authorization", "Bearer " + token);
                        if (cuerpo != null && !cuerpo.isEmpty()) {
                            c.setDoOutput(true);
                            c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                            try (OutputStream o = c.getOutputStream()) { o.write(cuerpo.getBytes("UTF-8")); }
                        }
                        estado = c.getResponseCode();
                        InputStream in = estado >= 400 ? c.getErrorStream() : c.getInputStream();
                        texto = in == null ? "" : leerTodo(in);
                    } catch (Exception e) { estado = 0; texto = ""; }
                }
                responder(id, estado, texto);
            }).start();
        }

        /** Busca el servidor en el Wi-Fi. Avisa con window.__buscado(direccion) ("" si no lo encontró). */
        @JavascriptInterface public void buscar() {
            new Thread(() -> {
                String base = encontrarServidor();
                if (base != null) prefs.edit().putString("servidor", base).apply();
                final String r = base == null ? "" : base;
                runOnUiThread(() -> web.evaluateJavascript("window.__buscado && window.__buscado(" + JSONObject.quote(r) + ")", null));
            }).start();
        }

        @JavascriptInterface public void abrir(String url) {
            try { Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url)); i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); startActivity(i); } catch (Exception ignorar) {}
        }
        @JavascriptInterface public void llamar(String telefono) {
            try { startActivity(new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + telefono))); } catch (Exception ignorar) {}
        }
        @JavascriptInterface public void mapa(String direccion) {
            try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("geo:0,0?q=" + Uri.encode(direccion)))); } catch (Exception ignorar) {}
        }
        @JavascriptInterface public void compartir(String texto) {
            try {
                Intent i = new Intent(Intent.ACTION_SEND);
                i.setType("text/plain");
                i.putExtra(Intent.EXTRA_TEXT, texto);
                startActivity(Intent.createChooser(i, "Compartir recibo"));
            } catch (Exception ignorar) {}
        }
    }

    private void responder(String id, int estado, String texto) {
        String b64 = Base64.encodeToString(texto.getBytes(java.nio.charset.StandardCharsets.UTF_8), Base64.NO_WRAP);
        runOnUiThread(() -> web.evaluateJavascript("window.__http && window.__http(" + JSONObject.quote(id) + "," + estado + ",'" + b64 + "')", null));
    }

    private static String leerTodo(InputStream in) throws Exception {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        byte[] buf = new byte[4096]; int n;
        while ((n = in.read(buf)) > 0) o.write(buf, 0, n);
        return o.toString("UTF-8");
    }

    // ---------- Búsqueda del servidor (igual que la app del vendedor) ----------

    /** Dirección completa: «192.168.1.10» pasa a http://192.168.1.10:3000; «https://…» (la de internet) se respeta tal cual. */
    private static String normalizar(String t) {
        t = t == null ? "" : t.trim();
        if (t.isEmpty()) return null;
        if (!t.startsWith("http://") && !t.startsWith("https://")) t = "http://" + t;
        try {
            URL u = new URL(t);
            if (u.getHost() == null || u.getHost().isEmpty()) return null;
            boolean seguro = u.getProtocol().equals("https");
            int puerto = u.getPort() > 0 ? u.getPort() : (seguro ? -1 : PUERTO);
            return u.getProtocol() + "://" + u.getHost() + (puerto > 0 ? ":" + puerto : "");
        } catch (Exception e) { return null; }
    }

    private static String leer(String direccion, int espera) {
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(direccion).openConnection();
            c.setConnectTimeout(espera); c.setReadTimeout(espera);
            if (c.getResponseCode() != 200) return null;
            return leerTodo(c.getInputStream());
        } catch (Exception e) { return null; }
    }

    private static boolean esFacthome(String base, int espera) {
        String r = leer(base + "/descubrir", espera);
        try { return r != null && "FactHome".equals(new JSONObject(r).optString("producto")); } catch (Exception e) { return false; }
    }

    private List<String> porAviso() {
        List<String> res = new ArrayList<>();
        try (DatagramSocket s = new DatagramSocket()) {
            s.setBroadcast(true);
            s.setSoTimeout(400);
            byte[] msg = "FACTHOME?".getBytes("UTF-8");
            List<InetAddress> destinos = new ArrayList<>();
            destinos.add(InetAddress.getByName("255.255.255.255"));
            try {
                WifiManager w = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                DhcpInfo di = w.getDhcpInfo();
                int bc = (di.ipAddress & di.netmask) | ~di.netmask;
                destinos.add(InetAddress.getByAddress(new byte[] { (byte) bc, (byte) (bc >> 8), (byte) (bc >> 16), (byte) (bc >> 24) }));
            } catch (Exception ignorar) {}
            for (InetAddress a : destinos) { try { s.send(new DatagramPacket(msg, msg.length, a, PUERTO_AVISO)); } catch (Exception ignorar) {} }
            long fin = System.currentTimeMillis() + 2000;
            byte[] buf = new byte[8192];
            while (System.currentTimeMillis() < fin) {
                DatagramPacket p = new DatagramPacket(buf, buf.length);
                try { s.receive(p); } catch (SocketTimeoutException t) { continue; }
                try {
                    JSONObject j = new JSONObject(new String(p.getData(), 0, p.getLength(), "UTF-8"));
                    if (!"FactHome".equals(j.optString("producto"))) continue;
                    JSONArray ds = j.optJSONArray("direcciones");
                    if (ds != null) for (int i = 0; i < ds.length(); i++) res.add(ds.getString(i));
                    else res.add("http://" + p.getAddress().getHostAddress() + ":" + j.optInt("puerto", PUERTO));
                } catch (Exception ignorar) {}
            }
        } catch (Exception ignorar) {}
        return res;
    }

    private String barrido() {
        try {
            WifiManager w = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            int ip = w.getDhcpInfo().ipAddress;
            if (ip == 0) return null;
            String prefijo = (ip & 0xff) + "." + ((ip >> 8) & 0xff) + "." + ((ip >> 16) & 0xff);
            ExecutorService ex = Executors.newFixedThreadPool(48);
            List<Future<String>> fs = new ArrayList<>();
            for (int n = 1; n < 255; n++) {
                final String base = "http://" + prefijo + "." + n + ":" + PUERTO;
                fs.add(ex.submit((Callable<String>) () -> esFacthome(base, 800) ? base : null));
            }
            String hallado = null;
            for (Future<String> f : fs) { String r = f.get(); if (r != null && hallado == null) hallado = r; }
            ex.shutdownNow();
            return hallado;
        } catch (Exception e) { return null; }
    }

    private String encontrarServidor() {
        for (String d : porAviso()) { String b = normalizar(d); if (b != null && esFacthome(b, 1500)) return b; }
        String local = "http://facthome.local:" + PUERTO;
        if (esFacthome(local, 2500)) return local;
        return barrido();
    }

    // ---------- Botón atrás: lo maneja la pantalla; si no hay a dónde volver, se cierra ----------

    @Override public void onBackPressed() {
        web.evaluateJavascript("window.__atras ? window.__atras() : false", v -> { if (!"true".equals(v)) finish(); });
    }
}

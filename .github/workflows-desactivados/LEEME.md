# Flujos desactivados

Estos flujos vienen de FactPOS y dependen de sus secretos, proyectos de Vercel/Supabase y firmas de instaladores.
Aquí **no corren**: GitHub solo ejecuta lo que está en `.github/workflows/`.

Se reactivan de uno en uno, devolviéndolos a `.github/workflows/`, cuando FactHome tenga sus propios proyectos y secretos
(los secretos del servidor van solo en la plataforma de despliegue, nunca en el código ni con `NEXT_PUBLIC_`).

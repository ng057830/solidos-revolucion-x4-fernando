# Un sólido, dos métodos

Aplicativo de cálculo integral para comparar capas cilíndricas y discos en el mismo ejercicio.

Región: y = √x, y = 0 y x = 4. Eje de giro: la recta x = 4.

- Capas cilíndricas respecto de x: V = 2π ∫₀⁴ (4 − x)√x dx.
- Discos respecto de y: V = π ∫₀² (4 − y²)² dy. El radio interior es cero.
- Ambos métodos dan V = 256π/15 ≈ 53,62 unidades cúbicas.

Incluye región 2D, sólido 3D, animación del giro, capas desplegables, sumas de punto medio y solución analítica por ambos métodos.

## Uso

Abre la página publicada en GitHub Pages. Para trabajar sin internet, descarga el repositorio completo y abre `ABRIR_APLICATIVO.html`; conserva sus archivos y la carpeta `vendor`.

La vista 3D requiere WebGL. Las bibliotecas Three.js 0.160.0 y KaTeX 0.16.11 están incluidas localmente, bajo sus respectivas licencias MIT.

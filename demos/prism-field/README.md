# Prism Field

A single-file three.js demo: a GPGPU particle field (65K → 4.2M particles) simulated entirely on the GPU.

- **Simulation**: `GPUComputationRenderer` ping-pongs position and velocity float textures. Each particle is pulled toward a parametric form (sphere, torus knot, spiral galaxy, double helix) by a spring, stirred by 3D curl noise, pushed by a pointer vortex and click shockwaves.
- **Core**: a 250K-vertex icosphere displaced in the vertex shader with simplex noise, with normals rebuilt analytically, shaded by `MeshPhysicalMaterial` (metal, iridescence, clearcoat) under a PMREM studio of HDR light panels.
- **Post**: HDR render → Unreal bloom → ACES tone mapping → radial chromatic aberration, vignette, film grain.
- **HUD**: live FPS, frame-time sparkline, draw calls, triangle count, GPU string.

Open `index.html` in a browser (it loads three.js from jsDelivr via an import map), or serve the folder:

```sh
npx serve demos/prism-field
```

Controls: drag to orbit, move to disturb, click for a shockwave, `1`–`4` switch forms, `Space` fires a centered shockwave, `H` hides the HUD.

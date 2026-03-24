window.DESIGN = {
  thesis: "Nature is the brand — every pixel is grown from algorithms, never placed by hand.",
  principles: [
    { title: "Procedural Everything", description: "Terrain, trees, water, sky — nothing is a static asset. Every element is generated from noise functions and parametric rules, ensuring the scene is alive and unrepeatable." },
    { title: "Continuous Time", description: "The day/night cycle is not a toggle but a smooth, infinite interpolation. Light color, fog density, sky gradient, and water reflections all respond to a single time parameter that never stops." },
    { title: "Shader-First Aesthetics", description: "Visual quality lives in GLSL, not in texture maps. Custom vertex and fragment shaders handle terrain displacement, water caustics, atmospheric scattering, and post-processing — giving the scene a painterly coherence that pre-baked assets cannot achieve." },
    { title: "Ambient Over Interactive", description: "This is a place to linger, not a game to win. The UI is minimal DOM overlays that recede. The scene rewards patience — watching light change, water shimmer, wind move through trees." }
  ],
  sections: [
    { title: "Visual Language", content: "## Aesthetic\n\nThe Wild Less Traveled is a fully procedural 3D nature scene rendered in Three.js. The palette shifts continuously with the day/night cycle: warm golden hours, cool blue twilights, deep amber sunsets. There are no hard color constants — everything is derived from the sun position.\n\n## Terrain\n\nGenerated from layered Perlin noise with octave blending. The terrain shader handles grass color variation, rocky outcrops at steep angles, and snow at altitude — all in a single fragment shader pass.\n\n## Post-Processing\n\nAn EffectComposer pipeline applies film grain, depth of field, and color grading. The grain is subtle and organic — it softens the CG precision into something that feels more like a memory than a render." },
    { title: "Motion & Atmosphere", content: "## Living World\n\nWater reflects the sky dome in real-time with Fresnel-based blending. Vegetation sways with vertex-shader wind displacement. Fog density tracks the time of day — thick at dawn, clear at noon, hazy at dusk.\n\n## Performance\n\nAll procedural generation happens on the GPU. The CPU manages the scene graph and time; the shaders do the heavy visual lifting. This keeps the scene running at 60fps on mid-range hardware despite the visual complexity." }
  ]
}

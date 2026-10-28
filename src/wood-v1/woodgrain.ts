/**
 * Procedural Canvas 2D wood grain background.
 * Renders sinusoidal grain lines, knot ellipses, and subtle noise.
 * Renders once on init and re-renders on window resize.
 */

export function initWoodgrain(): void {
  const canvas = document.getElementById('woodgrain-canvas') as HTMLCanvasElement | null;
  if (!canvas) return;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  function render() {
    const dpr = Math.min(window.devicePixelRatio, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;

    canvas!.width = w * dpr;
    canvas!.height = h * dpr;
    canvas!.style.width = `${w}px`;
    canvas!.style.height = `${h}px`;
    ctx!.scale(dpr, dpr);

    const isDark = document.documentElement.getAttribute('data-mode') !== 'light';

    // Base fill
    ctx!.fillStyle = isDark ? '#1C1915' : '#F5F0E8';
    ctx!.fillRect(0, 0, w, h);

    // Grain lines
    const grainColor = isDark ? 'rgba(200, 160, 100,' : 'rgba(100, 80, 40,';
    const lineCount = Math.floor(h / 3);

    for (let i = 0; i < lineCount; i++) {
      const y = (i / lineCount) * h;
      const opacity = 0.03 + Math.random() * 0.04;
      const amplitude = 1.5 + Math.sin(i * 0.02) * 2;
      const frequency = 0.003 + Math.sin(i * 0.005) * 0.001;

      ctx!.beginPath();
      ctx!.strokeStyle = `${grainColor} ${opacity})`;
      ctx!.lineWidth = 0.5 + Math.random() * 0.5;

      for (let x = 0; x <= w; x += 4) {
        const dy = Math.sin(x * frequency + i * 0.1) * amplitude
                 + Math.sin(x * frequency * 2.3 + i * 0.05) * amplitude * 0.4;
        if (x === 0) {
          ctx!.moveTo(x, y + dy);
        } else {
          ctx!.lineTo(x, y + dy);
        }
      }
      ctx!.stroke();
    }

    // Knot ellipses (sparse)
    const knotCount = 3 + Math.floor(Math.random() * 3);
    for (let k = 0; k < knotCount; k++) {
      const kx = Math.random() * w;
      const ky = Math.random() * h;
      const rx = 20 + Math.random() * 40;
      const ry = 40 + Math.random() * 80;
      const rings = 5 + Math.floor(Math.random() * 5);

      for (let r = 0; r < rings; r++) {
        const scale = 0.3 + (r / rings) * 0.7;
        const opacity = 0.02 + (1 - r / rings) * 0.03;

        ctx!.beginPath();
        ctx!.ellipse(kx, ky, rx * scale, ry * scale, Math.random() * 0.3, 0, Math.PI * 2);
        ctx!.strokeStyle = `${grainColor} ${opacity})`;
        ctx!.lineWidth = 0.5;
        ctx!.stroke();
      }
    }

    // Noise speckle
    const imageData = ctx!.getImageData(0, 0, canvas!.width, canvas!.height);
    const data = imageData.data;
    for (let p = 0; p < data.length; p += 4) {
      const noise = (Math.random() - 0.5) * 8;
      data[p] = Math.max(0, Math.min(255, data[p] + noise));
      data[p + 1] = Math.max(0, Math.min(255, data[p + 1] + noise));
      data[p + 2] = Math.max(0, Math.min(255, data[p + 2] + noise));
    }
    ctx!.putImageData(imageData, 0, 0);
  }

  render();

  let resizeTimeout: number;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimeout);
    resizeTimeout = window.setTimeout(render, 200);
  });
}

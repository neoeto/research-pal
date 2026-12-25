// Run against the Vite dev server with PLAYWRIGHT_MODULE / CHROME_PATH if needed.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

// Two page sizes, with colored strips at both edges to detect clipped rendering.
function fixturePdf() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>',
  ];
  for (const [index, width] of [600, 1000].entries()) {
    const stream = `1 0 0 rg 0 0 10 800 re f\n0 1 0 rg ${width - 10} 0 10 800 re f\n0 0 0 rg BT /F1 20 Tf 40 740 Td (Right edge regression) Tj ET\n`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} 800] /Resources << /Font << /F1 7 0 R >> >> /Contents ${4 + index * 2} 0 R >>`,
      `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`,
    );
  }
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  pdf += offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf).toString('base64');
}

(async () => {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
  });
  try {
    const page = await browser.newPage({ viewport: { width: 640, height: 1000 }, deviceScaleFactor: 2 });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      const text = message.text();
      // Chromium can block Vite's HMR websocket on an intercepted test document.
      const devServerError = text.startsWith('[vite] failed to connect to websocket') ||
        (text.startsWith('WebSocket connection to ') && text.includes('net::ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS'));
      if (message.type() === 'error' && !devServerError) errors.push(text);
    });
    await page.route('**/__pdf_viewer_test', route => route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html><body><div id="root" style="width:calc(100vw - 48px);max-width:760px;margin:24px auto"></div>
        <script type="module">
          import RefreshRuntime from '/@react-refresh';
          import React from '/node_modules/.vite/deps/react.js';
          import ReactDOM from '/node_modules/.vite/deps/react-dom_client.js';
          import '/src/index.css';
          RefreshRuntime.injectIntoGlobalHook(window);
          window.$RefreshReg$ = () => {};
          window.$RefreshSig$ = () => type => type;
          window.__vite_plugin_react_preamble_installed__ = true;
          const { PdfViewer } = await import('/src/components/PdfViewer.tsx');
          ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(PdfViewer, {
            base64: ${JSON.stringify(fixturePdf())}, highlightQuote: 'Right edge regression'
          }));
        </script></body></html>`,
    }));
    await page.goto(`${process.env.RESEARCH_PAL_BASE_URL || 'http://127.0.0.1:1420'}/__pdf_viewer_test`);

    async function waitForRender() {
      await page.waitForFunction(() => {
        const canvas = document.querySelector('canvas');
        if (!canvas || canvas.width <= 300 || !canvas.nextElementSibling.children.length) return false;
        const pixel = canvas.getContext('2d').getImageData(canvas.width - 4, Math.floor(canvas.height / 2), 1, 1).data;
        return pixel[1] > 240 && pixel[0] < 15;
      }).catch(async error => {
        const state = await page.locator('canvas').evaluateAll(canvases => canvases.map(canvas => ({
          width: canvas.width, height: canvas.height,
          pixel: Array.from(canvas.getContext('2d').getImageData(canvas.width - 4, Math.floor(canvas.height / 2), 1, 1).data),
          highlights: canvas.nextElementSibling.children.length,
        })));
        throw new Error(`${error.message}\n${JSON.stringify({ errors, state })}`);
      });
    }

    async function checkGeometry(fitted, pdfWidth = 600) {
      const geometry = await page.locator('canvas').evaluate(canvas => {
        const sheet = canvas.parentElement;
        const scroller = sheet.parentElement;
        const box = element => {
          const { left, top, right, width, height } = element.getBoundingClientRect();
          return { left, top, right, width, height };
        };
        return { canvas: box(canvas), highlight: box(canvas.nextElementSibling.firstElementChild), sheet: box(sheet), scroller: box(scroller), scrollWidth: scroller.scrollWidth, clientWidth: scroller.clientWidth };
      });
      assert.ok(Math.abs(geometry.sheet.width - geometry.canvas.width - 2) < 1, 'sheet must contain the full canvas');
      assert.ok(Math.abs((geometry.highlight.left - geometry.canvas.left) / geometry.canvas.width - 40 / pdfWidth) < 0.002, 'quote highlight must track horizontal scaling');
      assert.ok(Math.abs((geometry.highlight.top - geometry.canvas.top) / geometry.canvas.height - 40 / 800) < 0.002, 'quote highlight must track vertical scaling');
      if (fitted) {
        assert.ok(geometry.scrollWidth <= geometry.clientWidth + 1, 'fit mode must not overflow');
        assert.ok(geometry.canvas.left >= geometry.scroller.left, 'left edge must be visible');
        assert.ok(geometry.canvas.right <= geometry.scroller.right + 1, 'right edge must be visible');
      }
      return geometry;
    }

    await waitForRender();
    await checkGeometry(true);
    for (let i = 0; i < 3; i++) await page.getByRole('button', { name: '放大 PDF', exact: true }).click();
    await waitForRender();
    const zoomed = await checkGeometry(false);
    assert.ok(zoomed.scrollWidth > zoomed.clientWidth, 'manual zoom should allow horizontal scrolling');
    const edges = await page.locator('canvas').evaluate(canvas => {
      const scroller = canvas.parentElement.parentElement;
      scroller.scrollLeft = 0;
      const leftVisible = canvas.getBoundingClientRect().left >= scroller.getBoundingClientRect().left;
      scroller.scrollLeft = scroller.scrollWidth;
      const rightVisible = canvas.getBoundingClientRect().right <= scroller.getBoundingClientRect().right + 1;
      return { leftVisible, rightVisible };
    });
    assert.deepEqual(edges, { leftVisible: true, rightVisible: true }, 'both edges must remain reachable after zoom');
    await page.setViewportSize({ width: 480, height: 1000 });
    await waitForRender();
    const resized = await checkGeometry(false);
    assert.equal(resized.canvas.width, zoomed.canvas.width, 'resizing should preserve manual zoom');
    await page.getByRole('button', { name: '适应宽度', exact: true }).click();
    await waitForRender();
    await checkGeometry(true);
    await page.setViewportSize({ width: 1000, height: 1000 });
    await page.waitForFunction(() => document.querySelector('canvas').getBoundingClientRect().width > 700);
    await waitForRender();
    await checkGeometry(true);
    await page.getByRole('button', { name: '下一页', exact: true }).click();
    await page.getByText('2 / 2', { exact: true }).waitFor();
    await page.waitForFunction(() => {
      const canvas = document.querySelector('canvas');
      return canvas.getBoundingClientRect().height / canvas.getBoundingClientRect().width < 0.9;
    });
    await waitForRender();
    await checkGeometry(true, 1000);
    await page.getByRole('button', { name: '上一页', exact: true }).click();
    await page.waitForFunction(() => {
      const canvas = document.querySelector('canvas');
      return canvas.getBoundingClientRect().height / canvas.getBoundingClientRect().width > 1.3;
    });
    await waitForRender();
    await checkGeometry(true);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ ok: true, checks: ['full canvas edges', 'default fit', 'manual zoom and scrolling', 'resize', 'fit reset', 'mixed page sizes', 'quote highlight', 'retina rendering'], pageErrors: errors }));
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });

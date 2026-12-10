import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const VIEWPORTS = [
  [1280, 720],
  [1440, 900],
  [1920, 1080],
];
const MODES = [
  ['dark', 'Escuro'],
  ['light', 'Claro'],
];

export async function captureWorkspaceMatrix(qa) {
  const { button, clickText, command, evidence, execute, eventually, openSample, press } = qa;
  const cdp = (cmd, params = {}) => command('/ms/cdp/execute', 'POST', { cmd, params });
  const palette = async (name) => {
    await press('\uE009', 'k');
    await clickText(name, '[role=option]');
  };
  const matrix = [];
  const composerSelector = 'textarea[aria-label="Mensagem para o Dispatcher"]';
  const composer = () =>
    execute('return document.querySelector(arguments[0])?.value;', composerSelector);
  const inSlot = (slot) =>
    execute(
      "return Boolean(document.querySelector('[data-testid=\"dispatcher-slot-' + arguments[0] + '\"] ' + arguments[1])?.getClientRects().length);",
      slot,
      composerSelector,
    );
  async function capture(row, state) {
    const { data } = await cdp('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: true,
    });
    const png = Buffer.from(data, 'base64');
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    assert.deepEqual([width, height], row.viewport, 'actual image size');
    const filename = `qa02-${row.viewport.join('x')}-${row.theme}-${state}.png`;
    await writeFile(join(evidence, filename), png);
    row.captures.push(filename);
  }

  await openSample();
  await button('detalhe.ts');
  await eventually('two file tabs in the matrix fixture', () =>
    execute(
      'return [...document.querySelectorAll(\'[role="tab"]\')].filter(tab => /amostra.ts|detalhe.ts/.test(tab.textContent)).length === 2;',
    ),
  );
  try {
    for (const [width, height] of VIEWPORTS) {
      await cdp('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: false,
      });
      for (const [theme, label] of MODES) {
        const row = { viewport: [width, height], theme, captures: [] };
        await palette('Abrir Configurações');
        await clickText(label, 'label');
        await eventually('matrix theme applied', () =>
          execute('return document.documentElement.dataset.theme === arguments[0];', theme),
        );
        await button('detalhe.ts');
        const top = await execute(`
          const header = document.querySelector('[data-testid=workspace-topbar]');
          const search = header.children[1].querySelector('button');
          const r = search.getBoundingClientRect();
          const first = header.querySelector('[data-testid^=quota-orb-]').getBoundingClientRect();
          const last = [...header.querySelectorAll('[data-testid^=quota-orb-]')].at(-1).getBoundingClientRect();
          const controls = header.querySelector('[data-testid=window-controls]').getBoundingClientRect();
          return {
            viewport: [innerWidth, innerHeight], dpr: devicePixelRatio,
            offset: Math.abs((r.left + r.right) / 2 - innerWidth / 2),
            separated: first.left >= 0 && last.right <= r.left && r.right <= controls.left,
            documentOverflow: document.documentElement.scrollWidth > innerWidth ||
              document.documentElement.scrollHeight > innerHeight,
            ground: getComputedStyle(document.documentElement).getPropertyValue('--ground').trim(),
          };
        `);
        assert.deepEqual(top.viewport, row.viewport);
        assert.ok(Math.abs(top.dpr - 1) < 0.00001, `actual DPR ${top.dpr}`);
        assert.ok(top.separated && top.offset <= 1 && !top.documentOverflow, JSON.stringify(top));
        row.geometry = top;
        await capture(row, 'editor');

        const gear = 'button[aria-label="Configurações"][aria-haspopup="menu"]';
        await execute('document.querySelector(arguments[0]).focus();', gear);
        await press('\uE007');
        await eventually('layout flyout opened by keyboard', () =>
          execute(
            'return Boolean(document.activeElement?.closest("[data-testid=layout-flyout]"));',
          ),
        );
        const changedFocus = await execute('return document.activeElement.textContent;');
        await press('\uE015');
        assert.notEqual(await execute('return document.activeElement.textContent;'), changedFocus);
        await capture(row, 'flyout');
        await press('\uE00C');
        await eventually('layout flyout returned keyboard focus', () =>
          execute('return document.activeElement === document.querySelector(arguments[0]);', gear),
        );

        await button('Harness Studio · abrir o Dispatcher');
        await eventually('central Dispatcher', () => inSlot('tab'));
        const draft = await composer();
        await capture(row, 'dispatcher-central');
        await palette('Mover o Dispatcher para o painel inferior');
        await eventually('bottom Dispatcher', () => inSlot('panel'));
        const panelHeight = () =>
          execute(
            'return document.querySelector("[data-testid=dispatcher-panel]").getBoundingClientRect().height;',
          );
        const previousHeight = await panelHeight();
        await execute(
          'document.querySelector(\'[role="separator"][aria-label="Redimensionar painel inferior"]\').focus();',
        );
        await press('\uE013');
        await eventually(
          'panel grew by keyboard',
          async () => (await panelHeight()) > previousHeight,
        );
        await press('\uE015');
        await eventually(
          'keyboard restored panel height',
          async () => (await panelHeight()) === previousHeight,
        );
        assert.equal(await composer(), draft);
        await capture(row, 'dispatcher-inferior');
        await button('Mover o Dispatcher para o Agent Dock');
        await eventually('lateral Dispatcher', () => inSlot('dock'));
        assert.equal(await composer(), draft);
        await capture(row, 'dispatcher-lateral');
        await button('Devolver o Dispatcher às abas');
        await eventually('Dispatcher restored to the editor', () => inSlot('tab'));
        assert.equal(await composer(), draft);

        matrix.push(row);
      }
    }
  } finally {
    await cdp('Emulation.clearDeviceMetricsOverride');
    await writeFile(join(evidence, 'qa02-matrix.json'), `${JSON.stringify(matrix, null, 2)}\n`);
  }
  return matrix;
}

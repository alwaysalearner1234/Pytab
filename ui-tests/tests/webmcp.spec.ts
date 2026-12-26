import { expect, Page, test } from '@playwright/test';
import path from 'path';

const SHIM_PATH = path.join(__dirname, 'webmcp-shim.js');

interface IEnvelope {
  content: Array<{ type: string; text: string }>;
  structuredContent: Record<string, unknown> | null;
  isError: boolean;
}

async function bootstrap(page: Page): Promise<void> {
  await page.addInitScript({ path: SHIM_PATH });
  await page.goto('/');
  await page.waitForSelector('.jp-LabShell', { timeout: 120_000 });
  await page.waitForFunction(
    () => (window as any).__webmcpShim?.tools.length === 22,
    undefined,
    { timeout: 60_000 }
  );
}

async function exec(
  page: Page,
  name: string,
  args: Record<string, unknown> | string
): Promise<IEnvelope> {
  return page.evaluate(
    async ({ toolName, toolArgs }) =>
      (window as any).__webmcpShim.execute(toolName, toolArgs),
    { toolName: name, toolArgs: args }
  );
}

async function createNotebookWithCells(page: Page): Promise<string[]> {
  await exec(page, 'jupyter_create_notebook', { path: 'e2e.ipynb' });
  await page.waitForSelector('.jp-Notebook');
  await exec(page, 'jupyter_insert_cell', {
    index: 0,
    cellType: 'code',
    source: 'value = 1'
  });
  await exec(page, 'jupyter_insert_cell', {
    index: 1,
    cellType: 'code',
    source: 'print(value)'
  });
  const cells = await exec(page, 'jupyter_get_cells', {});
  const structured = cells.structuredContent as {
    cells: Array<{ cellId: string; sourceHash: string }>;
  };
  return structured.cells.map(cell => cell.cellId);
}

async function ensureAgentPanel(page: Page): Promise<void> {
  const toggle = page.locator('.webmcp-mode-toggle');
  if (!(await toggle.isVisible().catch(() => false))) {
    const tab = page.locator('.lm-TabBar-tab', { hasText: 'Agent' }).first();
    await tab.click({ force: true }).catch(() => undefined);
  }
  await expect(toggle).toBeVisible();
}

async function setProposeMode(page: Page): Promise<void> {
  await ensureAgentPanel(page);
  const propose = page.locator('.webmcp-mode-btn', { hasText: 'Propose' });
  await propose.click();
  await expect(propose).toHaveClass(/active/);
}

test.describe('PyTab WebMCP registration', () => {
  test.beforeEach(async ({ page }) => {
    await bootstrap(page);
  });

  test('registers the full 22-tool surface once', async ({ page }) => {
    const names = await page.evaluate(() =>
      (window as any).__webmcpShim.tools.map(
        (tool: { name: string }) => tool.name
      )
    );

    expect(names).toHaveLength(22);
    expect(new Set(names).size).toBe(22);
    for (const required of [
      'jupyter_get_context',
      'jupyter_get_cells',
      'jupyter_insert_cell',
      'jupyter_update_cell',
      'jupyter_delete_cell',
      'jupyter_run_cells',
      'jupyter_get_output_selection',
      'jupyter_reply_comment'
    ]) {
      expect(names).toContain(required);
    }
    await expect(page.locator('.webmcp-statusbar-item')).toContainText(
      'WebMCP ready'
    );
  });

  test('round-trips a read tool with JSON-stringified arguments', async ({
    page
  }) => {
    const result = await exec(page, 'jupyter_get_context', '{}');
    expect(result.isError).toBe(false);
    expect(result.structuredContent).toHaveProperty('workspace');
  });

  test('executes a verified update in Direct mode', async ({ page }) => {
    const [cellId] = await createNotebookWithCells(page);
    const read = await exec(page, 'jupyter_get_cells', {});
    const structured = read.structuredContent as {
      cells: Array<{ cellId: string; sourceHash: string }>;
    };
    const target = structured.cells.find(cell => cell.cellId === cellId)!;

    const update = await exec(page, 'jupyter_update_cell', {
      cellId,
      source: 'value = 2',
      expectedSourceHash: target.sourceHash
    });

    expect(update.isError).toBe(false);
    const after = await exec(page, 'jupyter_get_cells', {});
    const cells = (
      after.structuredContent as {
        cells: Array<{ cellId: string; source: string }>;
      }
    ).cells;
    expect(cells.find(cell => cell.cellId === cellId)?.source).toBe(
      'value = 2'
    );
  });
});

test.describe('Propose/Deny staging', () => {
  test.beforeEach(async ({ page }) => {
    await bootstrap(page);
  });

  test('stages update_cell and applies the accepted patch', async ({
    page
  }) => {
    const [cellId] = await createNotebookWithCells(page);
    await setProposeMode(page);
    const read = await exec(page, 'jupyter_get_cells', {});
    const structured = read.structuredContent as {
      cells: Array<{ cellId: string; sourceHash: string }>;
    };
    const hash = structured.cells.find(
      cell => cell.cellId === cellId
    )!.sourceHash;

    await page.evaluate(
      ({ id, expectedSourceHash }) => {
        (window as any).__pendingProposal = (
          window as any
        ).__webmcpShim.execute('jupyter_update_cell', {
          cellId: id,
          source: 'value = 99',
          expectedSourceHash
        });
      },
      { id: cellId, expectedSourceHash: hash }
    );

    const banner = page.locator('.webmcp-proposal-banner');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('update this cell');
    await banner.getByRole('button', { name: 'Accept' }).click();

    const result: IEnvelope = await page.evaluate(
      () => (window as any).__pendingProposal
    );
    expect(result.isError).toBe(false);
    expect(result.structuredContent).toMatchObject({ updated: true });
    await expect(banner).toHaveCount(0);
  });

  test('denies update_cell as a non-error PROPOSAL_DENIED result', async ({
    page
  }) => {
    const [cellId] = await createNotebookWithCells(page);
    await setProposeMode(page);
    const read = await exec(page, 'jupyter_get_cells', {});
    const structured = read.structuredContent as {
      cells: Array<{ cellId: string; sourceHash: string }>;
    };
    const hash = structured.cells.find(
      cell => cell.cellId === cellId
    )!.sourceHash;

    await page.evaluate(
      ({ id, expectedSourceHash }) => {
        (window as any).__pendingProposal = (
          window as any
        ).__webmcpShim.execute('jupyter_update_cell', {
          cellId: id,
          source: 'value = 42',
          expectedSourceHash
        });
      },
      { id: cellId, expectedSourceHash: hash }
    );

    const banner = page.locator('.webmcp-proposal-banner');
    await expect(banner).toBeVisible();
    await banner.locator('.webmcp-proposal-input').fill('keep the original');
    await banner.getByRole('button', { name: 'Deny' }).click();

    const result: IEnvelope = await page.evaluate(
      () => (window as any).__pendingProposal
    );
    expect(result.isError).toBe(false);
    expect(result.structuredContent).toMatchObject({
      code: 'PROPOSAL_DENIED',
      reason: 'keep the original'
    });
  });

  test('stages insert, delete, and run with inline previews', async ({
    page
  }) => {
    const cellIds = await createNotebookWithCells(page);
    await setProposeMode(page);

    const scenarios: Array<{
      label: string;
      start: () => Promise<unknown>;
      expected: string;
    }> = [
      {
        label: 'insert',
        expected: 'insert',
        start: async () =>
          page.evaluate(() => {
            (window as any).__pendingProposal = (
              window as any
            ).__webmcpShim.execute('jupyter_insert_cell', {
              index: 1,
              source: '# proposed'
            });
          })
      },
      {
        label: 'delete',
        expected: 'delete',
        start: async () =>
          page.evaluate(
            ({ cellId }) => {
              (window as any).__pendingProposal = (
                window as any
              ).__webmcpShim.execute('jupyter_delete_cell', {
                cellId
              });
            },
            { cellId: cellIds[0] }
          )
      },
      {
        label: 'run',
        expected: 'run',
        start: async () =>
          page.evaluate(
            ({ cellIds }) => {
              (window as any).__pendingProposal = (
                window as any
              ).__webmcpShim.execute('jupyter_run_cells', { cellIds });
            },
            { cellIds }
          )
      }
    ];

    for (const scenario of scenarios) {
      await scenario.start();
      const banner = page.locator('.webmcp-proposal-banner').first();
      await expect(banner).toBeVisible();
      await expect(banner).toContainText(scenario.expected);
      await banner.getByRole('button', { name: 'Deny' }).click();
      const result: IEnvelope = await page.evaluate(
        () => (window as any).__pendingProposal
      );
      expect(result.isError).toBe(false);
      expect(result.structuredContent).toMatchObject({
        code: 'PROPOSAL_DENIED'
      });
    }
  });

  test('keeps a proposal attached to its cell after the cell moves', async ({
    page
  }) => {
    const cellIds = await createNotebookWithCells(page);
    await setProposeMode(page);

    const canMove = await page.evaluate(() =>
      Boolean((window as any).jupyterapp?.commands)
    );
    test.skip(!canMove, 'jupyterapp global is unavailable in this build');

    const read = await exec(page, 'jupyter_get_cells', {});
    const structured = read.structuredContent as {
      cells: Array<{ cellId: string; sourceHash: string }>;
    };
    const target = structured.cells.find(cell => cell.cellId === cellIds[1])!;

    await page.evaluate(
      ({ id, expectedSourceHash }) => {
        (window as any).__pendingProposal = (
          window as any
        ).__webmcpShim.execute('jupyter_update_cell', {
          cellId: id,
          source: 'moved',
          expectedSourceHash
        });
      },
      { id: target.cellId, expectedSourceHash: target.sourceHash }
    );
    await expect(page.locator('.webmcp-proposal-banner')).toBeVisible();

    await page.evaluate(
      ({ id }) =>
        (window as any).__webmcpShim.execute('jupyter_focus_cell', {
          cellId: id
        }),
      { id: target.cellId }
    );
    await page.evaluate(() =>
      (window as any).jupyterapp.commands.execute('notebook:move-cell-up')
    );

    const banner = page.locator('.webmcp-proposal-banner');
    await expect(banner).toBeVisible();
    await banner.getByRole('button', { name: 'Accept' }).click();
    const result: IEnvelope = await page.evaluate(
      () => (window as any).__pendingProposal
    );
    expect(result.isError).toBe(false);
  });
});

test.describe('Shim-injected environments', () => {
  test('keeps the six non-WebMCP plugins working without modelContext', async ({
    browser
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto('/');
    await page.waitForSelector('.jp-LabShell', { timeout: 120_000 });

    await expect(page.locator('.webmcp-statusbar-item')).toContainText(
      'WebMCP unavailable'
    );
    await ensureAgentPanel(page);
    await expect(
      page.locator('.webmcp-mode-btn', { hasText: 'Direct' })
    ).toBeVisible();
    await expect(
      page.locator('.webmcp-tab', { hasText: 'Comments' })
    ).toBeVisible();
    await expect(
      page.locator('.webmcp-tab', { hasText: 'Access' })
    ).toBeVisible();
    await context.close();
  });
});

import { ISharedCell, ISharedCodeCell } from '@jupyter/ydoc';
import { IOutput } from '@jupyterlab/nbformat';
import { LIMITS } from '../limits';
import { ISerializedOutput } from '../types';

export function serializeCellOutputs(
  outputs: IOutput[] | undefined
): ISerializedOutput[] {
  if (!outputs || outputs.length === 0) {
    return [];
  }
  return outputs.map(out => {
    let text = '';
    const mimeTypes: string[] = [];

    if (out.output_type === 'stream') {
      const raw = (out as { text?: string | string[] }).text;
      text = Array.isArray(raw) ? raw.join('') : String(raw ?? '');
      mimeTypes.push('text/plain');
    } else if (out.output_type === 'error') {
      const errOut = out as {
        ename?: string;
        evalue?: string;
        traceback?: string[];
      };
      text = `${errOut.ename ?? 'Error'}: ${errOut.evalue ?? ''}`;
      if (Array.isArray(errOut.traceback) && errOut.traceback.length > 0) {
        text += '\n' + errOut.traceback.join('\n');
      }
      mimeTypes.push('application/vnd.jupyter.error');
    } else {
      const data = (out as { data?: Record<string, unknown> }).data;
      if (data && typeof data === 'object') {
        mimeTypes.push(...Object.keys(data));
        if (typeof data['text/plain'] === 'string') {
          text = data['text/plain'];
        } else if (Array.isArray(data['text/plain'])) {
          text = (data['text/plain'] as string[]).join('');
        } else if (typeof data['text/markdown'] === 'string') {
          text = data['text/markdown'];
        } else if (typeof data['text/html'] === 'string') {
          text = `[HTML output: ${(data['text/html'] as string).length} chars]`;
        } else if (mimeTypes.length > 0) {
          text = `[MIME output: ${mimeTypes.join(', ')}]`;
        }
      }
    }

    let truncated = false;
    if (text.length > LIMITS.MAX_CELL_OUTPUT_CHARS) {
      text =
        text.slice(0, LIMITS.MAX_CELL_OUTPUT_CHARS) + '\n...[output truncated]';
      truncated = true;
    }

    return {
      outputType: out.output_type,
      text,
      mimeTypes,
      truncated
    };
  });
}

export function getSharedCellOutputs(cell: ISharedCell): IOutput[] {
  if (cell.cell_type !== 'code') {
    return [];
  }
  const codeCell = cell as ISharedCodeCell;
  return typeof codeCell.getOutputs === 'function' ? codeCell.getOutputs() : [];
}

export function getSharedCellExecutionCount(cell: ISharedCell): number | null {
  if (cell.cell_type !== 'code') {
    return null;
  }
  const codeCell = cell as ISharedCodeCell;
  return typeof codeCell.execution_count === 'number'
    ? codeCell.execution_count
    : null;
}

export function getAllOutputTextForCell(cell: ISharedCell): string {
  const serialized = serializeCellOutputs(getSharedCellOutputs(cell));
  return serialized.map(o => o.text).join('\n');
}

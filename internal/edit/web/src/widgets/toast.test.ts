import assert from 'node:assert/strict';
import test from 'node:test';
import type { EventHandlers } from '../api';
import { mockApi } from '../mock';
import type { Receipt } from '../protocol';
import { Store } from '../store';
import { toastSlices, toastView, type ToastView } from './toast';

const receipt: Receipt = { id: 99, label: 'Deleted rule RoleRate', source: 'editor', files: [], time: '2026-12-09T10:00:00Z', note: '2 uses remain in its body' };

test('the toast offers Undo once the history arrives after the receipt', async () => {
  const api = mockApi({ latency: { request: 0, check: 0, values: 0 } });
  let handlers: EventHandlers | undefined;
  const subscribe = api.subscribe.bind(api);
  api.subscribe = given => { handlers = given; return subscribe(given); };
  const connected = await Store.connect(api);
  assert.ok(connected.kind === 'ok');
  const store = connected.value;
  const views: (ToastView | undefined)[] = [];
  store.watch(toastSlices, () => views.push(toastView(store.state)), { immediate: false });

  store.notify({ kind: 'receipt', action: 'apply', receipt });
  assert.equal(views.at(-1)?.action, undefined, 'no Undo before the history has the entry');
  handlers!.history({ entries: [receipt], cursor: 1 });
  assert.deepEqual(views.at(-1)?.action, { label: 'Undo' });
  assert.equal(views.at(-1)?.text, 'Deleted rule RoleRate', 'the label alone');
  assert.equal(views.at(-1)?.note, '2 uses remain in its body');

  store.notify({ kind: 'receipt', action: 'undo', receipt });
  handlers!.history({ entries: [receipt], cursor: 0 });
  assert.deepEqual(views.at(-1)?.action, { label: 'Redo' });
  store.dispose();
});

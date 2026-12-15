import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { field, HttpError, parseBody } from '../_shared/http.ts';
import { handlerOf, internalRequest } from './fake.ts';

const post = (body: string) => new Request('http://localhost/', { method: 'POST', body });
const ID = '00000000-0000-4000-8000-000000000001';

const SPEC = {
  id: field.uuid,
  note: field.optional(field.string(10)),
  mode: field.optional(field.oneOf(['a', 'b'])),
  who: field.optional(field.either(field.oneOf(['all']), field.arrayOf(field.uuid, 2))),
};

async function rejected(body: string): Promise<{ status: number; message: string }> {
  const e = await assertRejects(() => parseBody(post(body), SPEC), HttpError);
  return { status: e.status, message: e.message };
}

Deno.test('parseBody returns the named fields, typed, and ignores the rest', async () => {
  const body = await parseBody(post(JSON.stringify({ id: ID, note: 'hoi', who: [ID], extra: 1 })), SPEC);
  assertEquals(body, { id: ID, note: 'hoi', mode: undefined, who: [ID] });
  assertEquals((await parseBody(post(JSON.stringify({ id: ID, who: 'all' })), SPEC)).who, 'all');
});

Deno.test('parseBody answers 400 with the field that is wrong', async () => {
  assertEquals(await rejected('{'), { status: 400, message: 'body is not valid JSON' });
  assertEquals(await rejected('[]'), { status: 400, message: 'body must be an object' });
  assertEquals((await rejected('{}')).message, 'id: expected a uuid');
  assertEquals((await rejected(JSON.stringify({ id: 'x' }))).message, 'id: expected a uuid');
  assertEquals(
    (await rejected(JSON.stringify({ id: ID, note: 'x'.repeat(11) }))).message,
    'note: longer than 10 characters',
  );
  assertEquals((await rejected(JSON.stringify({ id: ID, mode: 'c' }))).message, 'mode: expected one of a, b');
  assertEquals((await rejected(JSON.stringify({ id: ID, who: [ID, ID, ID] }))).message, 'who: more than 2 items');
});

Deno.test('parseBody reads an empty body as {}', async () => {
  assertEquals(await parseBody(post(''), { flag: field.optional(field.boolean) }), { flag: undefined });
});

Deno.test('every function answers a bad body with a JSON 400, not a crash', async () => {
  for (const [path, body] of [
    ['../crazy88/index.ts', { id: 'not-a-uuid' }],
    ['../notify-decision/index.ts', {}],
    ['../send-push/index.ts', { title: 'x' }],
  ] as const) {
    const res = await (await handlerOf(path))(internalRequest('http://localhost/', body));
    assertEquals(res.status, 400, path);
    assertEquals(typeof (await res.json()).error, 'string', path);
  }
});

Deno.test('functions refuse a call without the hook secret or a user', async () => {
  const anon = new Request('http://localhost/', { method: 'POST', body: '{}' });
  assertEquals((await (await handlerOf('../notify-decision/index.ts'))(anon.clone())).status, 403);
  assertEquals((await (await handlerOf('../ping-user/index.ts'))(anon.clone())).status, 401);
});

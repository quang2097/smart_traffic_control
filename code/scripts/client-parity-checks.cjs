// Shared native UI acceptance checks. All accounts and responses are disposable
// in-memory fixtures; this never connects to the configured project database.
const assert = require('node:assert/strict');
function accountFixture(actor) {
  const targetId = '00000000-0000-4000-8000-000000000041';
  const users = [
    { ...actor, active: true },
    { id: targetId, name: 'Tài khoản kiểm thử trên thiết bị', email: 'very.long.disposable.account.for.native.layout.checks@example.com', role: 'user', active: true },
  ];
  const fixture = { users, targetId, mutations: [], failNext: false, handle };
  function handle(req, res) {
    if (!req.url.startsWith('/api/auth/users')) return false;
    const send = (data, status = 200) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(data)); };
    if (req.url === '/api/auth/users' && req.method === 'GET') { send({ users }); return true; }
    const match = req.url.match(/^\/api\/auth\/users\/([a-f0-9-]+)\/(lock|unlock|delete)$/);
    if (!match || req.method !== 'POST') { send({ message: 'Unknown fixture route' }, 404); return true; }
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      const [, id, action] = match;
      if (fixture.failNext) { fixture.failNext = false; send({ message: 'Fixture: hãy thử lại.' }, 503); return; }
      const row = users.find(user => user.id === id);
      if (!row || row.id === actor.id) { send({ message: 'Fixture account unavailable' }, 409); return; }
      if (action === 'delete') {
        if (JSON.parse(body || '{}').email !== row.email) { send({ message: 'Email mismatch' }, 400); return; }
        users.splice(users.indexOf(row), 1);
      } else row.active = action === 'unlock';
      fixture.mutations.push(action);
      send({ message: `Fixture: ${action}` });
    });
    return true;
  }
  return fixture;
}

async function checkClientParity(evaluate, wait, fixture, capture = async () => {}, back = () => evaluate(`window.dispatchEvent(new Event('traffic-back',{cancelable:true}))`)) {
  const row = `[data-account-id="${fixture.targetId}"]`;
  const button = action => `document.querySelector('${row} [data-account-action="${action}"]')`;
  const navigate = route => evaluate(`document.querySelector('[data-route="${route}"]').click()`);
  const confirm = `document.querySelector('.account-dialog[open] [value="confirm"]')`;
  const cancel = `document.querySelector('.account-dialog[open] [value="cancel"]')`;
  const open = action => evaluate(`${button(action)}.click()`);
  const finished = () => wait(`${button('delete')} && !${button('delete')}.disabled`);
  await navigate('administration');
  await wait(`${button('lock')} && !${button('lock')}.disabled`);
  assert.equal(await evaluate(`document.documentElement.scrollWidth > innerWidth`), false, 'Account list fits native viewport');
  assert.equal(await evaluate(`document.querySelectorAll('.account-row button:not(:disabled)').length`), 2, 'Own account cannot be modified');
  assert.ok(await evaluate(`Array.from(document.querySelectorAll('.account-row button')).every(el => el.getBoundingClientRect().height >= 44)`), 'Account actions have touch-sized targets');
  await evaluate(`document.querySelector('${row}').scrollIntoView({block:'center'})`);
  await capture('accounts');
  await open('lock');
  await wait(`document.querySelector('.account-dialog[open]')`);
  assert.equal(await evaluate(`document.querySelectorAll('.account-dialog[open]').length`), 1);
  await back();
  await wait(`!document.querySelector('.account-dialog[open]') && location.hash==='#administration'`);
  await finished();
  assert.deepEqual(fixture.mutations, [], 'Back cancels without changing the account');
  await open('lock'); await evaluate(`${confirm}.click()`);
  await wait(`${button('unlock')} && !${button('unlock')}.disabled`);
  assert.equal(fixture.users[1].active, false);
  await open('unlock'); await evaluate(`${confirm}.click()`);
  await wait(`${button('lock')} && !${button('lock')}.disabled`);
  assert.equal(fixture.users[1].active, true);
  fixture.failNext = true;
  await open('lock'); await evaluate(`${confirm}.click()`);
  await wait(`document.querySelector('#accounts-status').textContent.includes('hãy thử lại')`);
  await finished();
  assert.equal(fixture.users[1].active, true, 'Failed request preserves account state and allows retry');
  await open('delete');
  assert.equal(await evaluate(`${confirm}.disabled`), true);
  await evaluate(`document.querySelector('#delete-account-email').value='wrong@example.com';document.querySelector('#delete-account-email').dispatchEvent(new Event('input'))`);
  assert.equal(await evaluate(`${confirm}.disabled`), true);
  assert.equal(await evaluate(`document.documentElement.scrollWidth > innerWidth`), false, 'Confirmation fits native viewport');
  await capture('account-delete');
  await evaluate(`${cancel}.click()`); await finished();
  await open('delete');
  await evaluate(`document.querySelector('#delete-account-email').value=${JSON.stringify(fixture.users[1].email)};document.querySelector('#delete-account-email').dispatchEvent(new Event('input'))`);
  assert.equal(await evaluate(`${confirm}.disabled`), false);
  await evaluate(`${confirm}.click()`);
  await wait(`!document.querySelector('${row}')`);
  assert.deepEqual(fixture.mutations, ['lock', 'unlock', 'delete']);
  await navigate('simulation'); await wait(`document.querySelector('#compare-start')`);
  assert.equal(await evaluate(`document.querySelector('#sim-fleet')?.hidden`), true, 'Advanced fleet controls are hidden');
  assert.equal(await evaluate(`document.querySelector('#sim-entity-kind,#sim-run-details,#sim-copy-run')`), null, 'Removed inspectors stay absent');
  assert.equal(await evaluate(`Array.from(document.querySelectorAll('.demo-comparison summary')).some(el=>el.textContent.includes('Cách đọc'))`), false);
  assert.equal(await evaluate(`document.documentElement.scrollWidth > innerWidth`), false, 'Simulation fits native viewport');
  await capture('simulation-parity');
}
module.exports = { accountFixture, checkClientParity };

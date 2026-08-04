/*
  Tests for ninja-forms v1.2.

    npm install playwright
    node test/ninja-forms.test.mjs

  Ninja Forms needs WordPress, so instead of a real install this drives
  the script with the exact `nfFormSubmitResponse` payload shape a live
  Ninja 3 form produces — captured from a real submission, field types,
  timestamped admin keys and all. A minimal jQuery shim supplies the
  on/trigger pair the script uses.
*/

import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright';

const HERE = dirname(fileURLToPath(import.meta.url));
const RAW = readFileSync(join(HERE, '..', 'ninja-forms'), 'utf8');
const SOURCE = RAW.replace(/^\s*<script>/, '').replace(/<\/script>\s*$/, '');

const EVENT_NAME = 'nj_form_submit';
const sha256 = (s) => createHash('sha256').update(s, 'utf8').digest('hex');

const script = (country) => {
  if (!country) return SOURCE;
  const flag = `var DEFAULT_COUNTRY = '${country}';`;
  const out = SOURCE.replace(/var DEFAULT_COUNTRY = '[A-Za-z]{2}';/, flag);
  if (!out.includes(flag)) throw new Error('could not set DEFAULT_COUNTRY');
  return out;
};

/* ── A Ninja field, shaped as the real payload delivers it ───────────── */

const field = (id, type, key, label, value, pii) => ({
  id, type, key, label, value,
  personally_identifiable: pii,
  objectType: 'Field',
  // The real payload duplicates everything under `settings`, including
  // the value. Included so the shim is not easier than reality.
  settings: { id, type, key, label, value, order: id }
});

// The live contact form this was built against.
const CONTACT_FORM = {
  1: field(1, 'textbox',    'contact_name_1591628809250',      'Contact Name',        'Nathan O\'Connor', ''),
  2: field(2, 'email',      'email_address_1591628823943',     'Email Address',       'Jane.Doe+Forms@Gmail.com', 1),
  3: field(3, 'textarea',   'message',                         'Message',             'this is a test email', undefined),
  4: field(4, 'submit',     'submit',                          'Submit',              '', undefined),
  5: field(5, 'textbox',    'company_name_1591628903928',      'Company Name',        'Acme Widgets Ltd', ''),
  6: field(6, 'phone',      'phone_number_1591628815568',      'Phone Number',        '07713 638407', 1),
  7: field(7, 'listselect', 'reason_for_enquiry_1591538913143','Reason For Enquiry*', 'Sickness absence', undefined)
};

const ADDRESS_FORM = {
  1: field(1, 'firstname',   'first_name_1600000000001', 'First Name', 'John', 1),
  2: field(2, 'lastname',    'last_name_1600000000002',  'Last Name',  'Doe',  1),
  3: field(3, 'address',     'address_1600000000003',    'Address',    '123 New Rd', 1),
  4: field(4, 'city',        'city_1600000000004',       'City',       'Southampton', ''),
  5: field(5, 'zip',         'zip_1600000000005',        'Postcode',   'SO99 9XX', ''),
  6: field(6, 'listcountry', 'country_1600000000006',    'Country',    'United Kingdom', ''),
  7: field(7, 'liststate',   'state_1600000000007',      'County',     'Hampshire', '')
};

const PAGE = `<!doctype html><meta charset="utf-8"><title>ninja</title>`;

/* ── Harness ─────────────────────────────────────────────────────────── */

const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(PAGE);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://localhost:${server.address().port}`;

const browser = await chromium.launch();

// Enough jQuery for document.on / document.trigger, plus nfForms, plus a
// dataLayer that records the way GTM would see it.
const SHIM = `
  window.__handlers = {};
  window.jQuery = function (target) {
    return {
      on: function (evt, fn) {
        (window.__handlers[evt] = window.__handlers[evt] || []).push(fn);
      }
    };
  };
  window.jQuery.fn = { jquery: '3.7.1' };
  window.__fire = function (evt, data) {
    (window.__handlers[evt] || []).forEach(function (fn) { fn({}, data); });
  };
  window.nfForms = [{ id: '1', settings: { title: 'Contact Me' } }];
  window.dataLayer = [];
  window.dataLayer.push = function (obj) {
    var copy = {};
    for (var k in obj) {
      if (obj.hasOwnProperty(k) && typeof obj[k] !== 'function') copy[k] = obj[k];
    }
    Array.prototype.push.call(window.dataLayer, copy);
    window.__record(copy);
    return window.dataLayer.length;
  };`;

let passed = 0;
const failures = [];

function check(name, condition, detail) {
  if (condition) { passed++; console.log(`  ✓ ${name}`); }
  else { failures.push(`${name}${detail ? ` — ${detail}` : ''}`); console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
}

async function submit(fields, opts = {}) {
  const ctx = await browser.newContext();
  const pg = await ctx.newPage();
  const records = [];
  await pg.exposeFunction('__record', (o) => { records.push(o); });
  await pg.addInitScript(SHIM);
  if (opts.consent !== 'none') {
    await pg.addInitScript(`window.dataLayer.push(['consent','default',
      { ad_user_data: 'granted', ad_storage: 'granted' }]);`);
  }
  const copies = opts.installs || 1;
  for (let i = 0; i < copies; i++) await pg.addInitScript(script(opts.country));
  await pg.goto(BASE);
  if (opts.before) await pg.evaluate(opts.before);
  await pg.evaluate(
    ([f, id]) => window.__fire('nfFormSubmitResponse',
      { id, response: { data: { fields: f } } }),
    [fields, opts.formId ?? 1]
  );
  await pg.waitForTimeout(250);
  await ctx.close();
  const submissions = records.filter((r) => r.event === EVENT_NAME);
  return { records, submissions, blob: JSON.stringify(records) };
}

/* ── Static checks ───────────────────────────────────────────────────── */

console.log('\nGTM Custom HTML compatibility');
{
  const braces = SOURCE.match(/\{\{[^}]*\}\}/g) || [];
  check('no GTM variable syntax anywhere', braces.length === 0, braces.join(', '));
  check('wrapped in <script> tags for pasting',
    /^\s*<script>/.test(RAW) && /<\/script>\s*$/.test(RAW));
  check('no stray closing script tag in the body', !SOURCE.includes('</script>'));
}

/* ── The live contact form ───────────────────────────────────────────── */

console.log('\nthe real contact form payload');
{
  const { submissions, blob } = await submit(CONTACT_FORM);
  const ud = submissions[0]?.user_data || {};
  const addr = ud.address || {};

  check('one form_submit', submissions.length === 1, `got ${submissions.length}`);
  check('form name read from nfForms',
    submissions[0]?.form_details?.form_name === 'Contact Me',
    submissions[0]?.form_details?.form_name);

  check('email matched by TYPE, gmail plus + dots stripped',
    ud.sha256_email_address === sha256('janedoe@gmail.com'), ud.sha256_email_address);
  check('phone matched by TYPE, normalised to E.164',
    ud.sha256_phone_number === sha256('+447713638407'), ud.sha256_phone_number);
  check('contact_name matched by KEY, timestamp stripped, split to first',
    addr.sha256_first_name === sha256('nathan'));
  check('...and to last', addr.sha256_last_name === sha256('o\'connor'));

  // The reason this script was rewritten.
  check('"Sickness absence" never leaves the page',
    !blob.toLowerCase().includes('sickness'), blob.slice(0, 200));
  check('free-text message dropped', !blob.toLowerCase().includes('test email'));
  check('company_name is not read as a person', !blob.toLowerCase().includes('acme'));
  check('the submit button is not a field', !blob.includes('"submit"'));
}

/* ── Structural type matching ────────────────────────────────────────── */

console.log('\nNinja field types');
{
  const { submissions, blob } = await submit(ADDRESS_FORM, { formId: 9 });
  const ud = submissions[0]?.user_data || {};
  const addr = ud.address || {};
  check('firstname type', addr.sha256_first_name === sha256('john'));
  check('lastname type', addr.sha256_last_name === sha256('doe'));
  check('address type → hashed street', addr.sha256_street === sha256('123 new rd'));
  check('city type → clear text', addr.city === 'southampton', addr.city);
  check('zip type → clear text, space kept', addr.postal_code === 'so99 9xx', addr.postal_code);
  check('listcountry type → alpha-2', addr.country === 'GB', addr.country);
  check('liststate type → clear text region', addr.region === 'hampshire', addr.region);
  check('unknown form id falls back to a generated name',
    submissions[0]?.form_details?.form_name === 'ninja_form_9',
    submissions[0]?.form_details?.form_name);
  check('no plain-text value anywhere it should not be',
    !blob.includes('123 New Rd'));
}

/* ── Label independence: the whole point of matching on type ─────────── */

console.log('\nlabels are ignored');
{
  const renamed = JSON.parse(JSON.stringify(CONTACT_FORM));
  renamed[2].label = 'Drop us a line';        // client renames it in the admin
  renamed[6].label = 'Best number for you';
  const { submissions } = await submit(renamed);
  const ud = submissions[0]?.user_data || {};
  check('renaming the email label does not break matching',
    ud.sha256_email_address === sha256('janedoe@gmail.com'));
  check('renaming the phone label does not break matching',
    ud.sha256_phone_number === sha256('+447713638407'));
}

/* ── Consent ─────────────────────────────────────────────────────────── */

console.log('\nconsent');
{
  const { submissions, blob } = await submit(CONTACT_FORM, { consent: 'none' });
  check('no consent signal → no user_data', !submissions[0]?.user_data);
  check('no consent signal → still reports the submission',
    submissions.length === 1 && !!submissions[0].form_details);
  check('no consent signal → nothing personal anywhere',
    !blob.toLowerCase().includes('nathan') && !blob.includes('sha256'));
}
{
  const { submissions } = await submit(CONTACT_FORM, {
    consent: 'none',
    before: () => window.dataLayer.push(
      ['consent', 'update', { ad_user_data: 'denied' }])
  });
  check('explicit denial → no user_data', !submissions[0]?.user_data);
}
{
  const { submissions } = await submit(CONTACT_FORM, {
    consent: 'none',
    before: () => window.dataLayer.push(
      ['consent', 'update', { ad_user_data: 'granted' }])
  });
  check('explicit grant → user_data', !!submissions[0]?.user_data);
}

/* ── Robustness ──────────────────────────────────────────────────────── */

console.log('\nbad and hostile payloads');
{
  // The old script dereferenced response.data.fields unguarded and threw
  // on any validation-failure response.
  const ctx = await browser.newContext();
  const pg = await ctx.newPage();
  const records = [];
  const errors = [];
  await pg.exposeFunction('__record', (o) => { records.push(o); });
  pg.on('pageerror', (e) => errors.push(e.message));
  await pg.addInitScript(SHIM);
  await pg.addInitScript(script());
  await pg.goto(BASE);
  // Each fired separately and caught, so a script that throws reports a
  // failure instead of taking the runner down with it.
  for (const payload of [
    { id: 1, response: { errors: ['bad'] } },
    { id: 1 },
    null,
    { id: 1, response: { data: {} } }
  ]) {
    try {
      await pg.evaluate((p) => window.__fire('nfFormSubmitResponse', p), payload);
    } catch (err) {
      errors.push(err.message.split('\n')[0]);
    }
  }
  await pg.waitForTimeout(150);
  await ctx.close();
  check('a validation-error response does not throw', errors.length === 0, errors.join('; '));
  check('and pushes nothing', records.length === 0, `got ${records.length}`);
}
{
  const { submissions } = await submit(CONTACT_FORM, { installs: 3 });
  check('tag firing three times still pushes once',
    submissions.length === 1, `got ${submissions.length}`);
}
{
  const { submissions } = await submit(CONTACT_FORM, { formId: 1, country: 'IT' });
  check('DEFAULT_COUNTRY is honoured (IT keeps the trunk zero)',
    submissions[0]?.user_data?.sha256_phone_number === sha256('+3907713638407'),
    submissions[0]?.user_data?.sha256_phone_number);
}
{
  const empty = { 1: field(1, 'textarea', 'message', 'Message', 'hello', undefined) };
  const { submissions } = await submit(empty);
  check('a form with nothing matchable still reports the submission',
    submissions.length === 1 && !submissions[0].user_data);
}

/* ── Result ──────────────────────────────────────────────────────────── */

await browser.close();
server.close();

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('\nfailures:');
  failures.forEach((f) => console.log(`  • ${f}`));
  process.exit(1);
}

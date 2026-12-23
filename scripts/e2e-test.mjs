// Tests the running system through its real HTTP APIs. Needs Node 18+ and all services up.
// Usage: node scripts/e2e-test.mjs
// Creates throwaway accounts; it never touches existing ones.
import { randomUUID } from 'node:crypto';

const ACCOUNT = process.env.ACCOUNT_URL || 'http://localhost:8081';
const TRANSACTION = process.env.TRANSACTION_URL || 'http://localhost:8082';
const NOTIFICATION = process.env.NOTIFICATION_URL || 'http://localhost:8083';
const MAILHOG = process.env.MAILHOG_URL || 'http://localhost:8025';

let passed = 0;
let failed = 0;

function check(name, ok, detail = '') {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`);
}

async function call(method, url, { token, body, headers = {} } = {}) {
  const response = await fetch(url, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: response.status, data };
}

async function newUser(name, initialBalance) {
  const email = `${name.toLowerCase()}-${randomUUID().slice(0, 8)}@example.com`;
  const password = randomUUID();
  const created = await call('POST', `${ACCOUNT}/api/accounts`, {
    body: { name, email, password, initialBalance },
  });
  const login = await call('POST', `${ACCOUNT}/auth/login`, { body: { email, password } });
  if (created.status !== 201 || login.status !== 200) {
    throw new Error(`Could not create test user: ${created.status} ${login.status}`);
  }
  return { id: created.data.id, email, token: login.data.token };
}

const balance = async (user) =>
  Number((await call('GET', `${ACCOUNT}/api/accounts/me`, { token: user.token })).data.balance);

const pay = (from, to, amount, idempotencyKey = randomUUID()) =>
  call('POST', `${TRANSACTION}/api/transactions`, {
    token: from.token,
    body: { senderId: from.id, receiverId: to.id, amount, idempotencyKey },
  });

for (const [name, url] of Object.entries({ account: ACCOUNT, transaction: TRANSACTION, notification: NOTIFICATION })) {
  const { status } = await call('GET', `${url}/health`);
  check(`${name}-service is healthy`, status === 200, `status ${status}`);
}

const alice = await newUser('Alice', 1000);
const bob = await newUser('Bob', 100);
check('users can register and log in', true);

let r = await call('POST', `${ACCOUNT}/auth/login`, { body: { email: alice.email, password: 'wrong-password' } });
check('wrong password is refused', r.status === 401, `status ${r.status}`);

r = await call('GET', `${ACCOUNT}/api/accounts/lookup?email=${encodeURIComponent(bob.email)}`, { token: alice.token });
check('recipient is found by email', r.status === 200 && r.data.id === bob.id, `status ${r.status}`);

// Payment
const key = randomUUID();
const payment = await pay(alice, bob, 250.5, key);
check('payment succeeds', payment.status === 201 && payment.data.status === 'SUCCESS', JSON.stringify(payment));
check('sender is debited and receiver credited', (await balance(alice)) === 749.5 && (await balance(bob)) === 350.5);

r = await pay(alice, bob, 250.5, key);
check('same key returns the same payment', r.status === 200 && r.data.id === payment.data.id, `status ${r.status}`);
r = await pay(alice, bob, 1, key);
check('same key for another payment is refused', r.status === 409, `status ${r.status}`);
check('repeats did not move money', (await balance(alice)) === 749.5);

// Rejections
r = await pay(alice, bob, 100000);
check('insufficient balance is declined', r.status === 422 && r.data.code === 'INSUFFICIENT_BALANCE', JSON.stringify(r));
r = await pay(alice, { id: randomUUID() }, 10);
check('unknown receiver is declined', r.status === 422 && r.data.code === 'RECEIVER_NOT_FOUND', JSON.stringify(r));
r = await pay(alice, bob, -5);
check('negative amount is invalid', r.status === 400, `status ${r.status}`);
r = await pay(alice, alice, 5);
check('paying yourself is invalid', r.status === 400, `status ${r.status}`);
r = await pay({ id: bob.id, token: alice.token }, alice, 5);
check("paying from someone else's account is forbidden", r.status === 403, `status ${r.status}`);
r = await call('GET', `${TRANSACTION}/api/transactions`);
check('no token is unauthorized', r.status === 401, `status ${r.status}`);
r = await call('GET', `${ACCOUNT}/api/accounts/${bob.id}`, { token: alice.token });
check("someone else's account is private", r.status === 403, `status ${r.status}`);
r = await call('POST', `${ACCOUNT}/internal/transfers`, { token: alice.token, body: {} });
check('internal transfer endpoint refuses users', r.status === 401, `status ${r.status}`);
check('rejected requests moved no money', (await balance(alice)) === 749.5 && (await balance(bob)) === 350.5);

// History
r = await call('GET', `${TRANSACTION}/api/transactions/${payment.data.id}`, { token: bob.token });
check('receiver can open the transaction', r.status === 200, `status ${r.status}`);
r = await call('GET', `${TRANSACTION}/api/transactions?status=SUCCESS`, { token: alice.token });
check('history lists the payment', r.data.totalElements === 1 && r.data.content[0].id === payment.data.id, JSON.stringify(r));
r = await call('GET', `${TRANSACTION}/api/transactions/summary`, { token: alice.token });
check('summary totals are right', Number(r.data.totalSent) === 250.5 && r.data.failed === 2, JSON.stringify(r.data));

// Refund
const refundUrl = `${TRANSACTION}/api/transactions/${payment.data.id}/refund`;
r = await call('POST', refundUrl, { token: alice.token });
check('sender cannot refund themselves', r.status === 403, `status ${r.status}`);
const refund = await call('POST', refundUrl, { token: bob.token });
check('receiver can refund', refund.status === 201 && refund.data.type === 'REFUND', JSON.stringify(refund));
r = await call('POST', refundUrl, { token: bob.token });
check('second refund changes nothing', r.status === 200 && r.data.id === refund.data.id, `status ${r.status}`);
check('refund restored both balances', (await balance(alice)) === 1000 && (await balance(bob)) === 100);

// Concurrency
const carol = await newUser('Carol', 100);
const dave = await newUser('Dave', 0);
const sameKey = randomUUID();
const burst = await Promise.all(Array.from({ length: 25 }, () => pay(carol, dave, 10, sameKey)));
check('25 simultaneous duplicates: every answer is success or "in progress"',
  burst.every((x) => [200, 201, 409].includes(x.status)), burst.map((x) => x.status).join());
check('25 simultaneous duplicates charged once', (await balance(carol)) === 90 && (await balance(dave)) === 10);

// Every payment must end as success or decline; "in progress" is retried with the same key.
const payUntilFinal = async (amount) => {
  const k = randomUUID();
  for (let i = 0; i < 400; i++) {
    const x = await pay(carol, dave, amount, k);
    if (x.status !== 409) return x.status;
    await new Promise((resolve) => setTimeout(resolve, 10 + Math.random() * 40));
  }
  return 'timeout';
};
const race = await Promise.all(Array.from({ length: 20 }, () => payUntilFinal(20)));
check('20 different payments racing for 90: exactly 4 of 20 each succeed',
  race.filter((s) => s === 201).length === 4 && race.filter((s) => s === 422).length === 16, race.join());
check('no overdraft and no money created', (await balance(carol)) === 10 && (await balance(dave)) === 90);

// Emails (Kafka -> notification-service -> SMTP)
const mailsAbout = async (id) => {
  const { data } = await call('GET', `${MAILHOG}/api/v2/search?kind=containing&query=${id}`);
  return data.total;
};
let mails = 0;
try {
  for (let i = 0; i < 40 && mails < 2; i++) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    mails = await mailsAbout(payment.data.id);
  }
  await new Promise((resolve) => setTimeout(resolve, 1500));
  mails = await mailsAbout(payment.data.id);
  check('payment sends exactly one email to each side', mails === 2, `${mails} emails`);
  const refundMails = await mailsAbout(refund.data.id);
  check('refund sends exactly one email to each side', refundMails === 2, `${refundMails} emails`);
} catch (error) {
  check('MailHog is reachable', false, error.message);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

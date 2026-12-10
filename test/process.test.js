'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Engine } = require('../src/engine');
const dmn = require('../src/dmn');

const visited = (x) => x.trace.map((t) => t.name);

function paidOrder(engine, items = [{ productId: 'burger', qty: 1 }, { productId: 'cola', qty: 1 }]) {
  const cart = engine.checkout(items);
  return engine.pay(cart.id);
}

function deliveredOrder(engine) {
  const order = paidOrder(engine);
  engine.kitchenCheck(order.id, true);
  engine.scan(order.id, 'ok');
  return engine.handOver(order.id);
}

test('DMN: reads the FIRST hit policy and 7 rules from the .dmn file', () => {
  const t = dmn.loadTable();
  assert.equal(t.hitPolicy, 'FIRST');
  assert.equal(t.rules.length, 7);
  assert.deepEqual(t.inputs, ['Complaint type', 'Severity', 'Recurring issue', 'Safety issue']);
});

test('DMN: every rule of the table', () => {
  const cases = [
    [{ type: 'Cold food', severity: 'Low', recurring: 'No', safety: 'Yes' }, 1, 'Stop service and resolve the issue', 'Manager'],
    [{ type: 'Missing item', severity: 'High', recurring: 'Yes', safety: 'No' }, 2, 'Individual assessment', 'Manager'],
    [{ type: 'Missing item', severity: 'Low', recurring: 'No', safety: 'No' }, 3, 'Item completion', 'Service'],
    [{ type: 'Incorrect item', severity: 'Medium', recurring: 'No', safety: 'No' }, 4, 'Order replacement', 'Service'],
    [{ type: 'Cold food', severity: 'Medium', recurring: 'No', safety: 'No' }, 5, 'Prepare a new item', 'Kitchen'],
    [{ type: 'Other complaint', severity: 'Medium', recurring: 'No', safety: 'No' }, 6, 'Correction according to SOP', 'Shift supervisor'],
    [{ type: 'Other complaint', severity: 'High', recurring: 'No', safety: 'No' }, 7, 'Individual assessment', 'Manager'],
  ];
  for (const [facts, rule, method, resp] of cases) {
    const r = dmn.evaluate(facts);
    assert.equal(r.rule.number, rule, JSON.stringify(facts));
    assert.equal(r.resolutionMethod, method);
    assert.equal(r.responsibility, resp);
  }
});

test('DMN: FIRST hit policy picks the safety rule even when another rule also matches', () => {
  const r = dmn.evaluate({ type: 'Other complaint', severity: 'High', recurring: 'Yes', safety: 'Yes' });
  assert.equal(r.rule.number, 1);
});

test('DMN: a combination no rule covers goes to the manager', () => {
  const r = dmn.evaluate({ type: 'Missing item', severity: 'High', recurring: 'No', safety: 'No' });
  assert.equal(r.matched, false);
  assert.equal(r.handler, 'Manager');
});

test('Happy path: order, stock check, payment, kitchen, scan, hand over, customer accepts', () => {
  const engine = new Engine();
  const before = engine.inventory.patty.stock;
  const cart = engine.checkout([{ productId: 'burger', qty: 2 }, { productId: 'cola', qty: 1 }]);
  assert.equal(cart.state, 'awaiting-payment');
  assert.equal(engine.inventory.patty.reserved, 2); // REQ-F-05

  const order = engine.pay(cart.id);
  assert.equal(order.status, 'in process'); // UC-01 acceptance criterion
  assert.equal(order.items.length, 2);

  engine.kitchenCheck(order.id, true);
  assert.equal(engine.scan(order.id, 'ok').status, 'ready for delivery');
  assert.equal(engine.handOver(order.id).status, 'issued');
  assert.equal(engine.inventory.patty.stock, before - 2); // REQ-F-06
  assert.equal(engine.inventory.patty.reserved, 0);

  const done = engine.customerAccepts(order.id);
  assert.equal(done.stage, 'closed');
  assert.ok(done.completedAt);
  const steps = visited(done);
  for (const s of ['Order creation', 'Checks inventory', 'Reserves inventory', 'Pays for the order', 'Checks the output',
    'Assembly', 'Scans the order', 'Hands over the order', 'Updates ingredient inventory', 'Order accepted']) {
    assert.ok(steps.includes(s), `missing step ${s}`);
  }
});

test('Exception: not enough stock, customer is notified, modifies the order and pays', () => {
  const engine = new Engine();
  const cart = engine.checkout([{ productId: 'burger', qty: 5 }]); // only 4 patties
  assert.equal(cart.state, 'needs-modification');
  assert.equal(cart.shortages[0].material, 'patty');
  assert.ok(visited(cart).includes('Notifies the customer that the order cannot be processed'));
  assert.throws(() => engine.pay(cart.id), /modify the order/); // REQ-F-14

  const modified = engine.modifyCart(cart.id, [{ productId: 'burger', qty: 3 }]);
  assert.equal(modified.state, 'awaiting-payment');
  assert.ok(visited(modified).includes('Modifies the order'));
  assert.equal(engine.pay(cart.id).status, 'in process');
});

test('Exception: kitchen finds a problem and corrects the output', () => {
  const engine = new Engine();
  const order = paidOrder(engine);
  engine.kitchenCheck(order.id, false, 'fries missing');
  assert.throws(() => engine.scan(order.id, 'ok'));
  engine.kitchenCheck(order.id, true);
  const o = engine.scan(order.id, 'ok');
  assert.equal(o.kitchen.corrections, 1);
  assert.ok(visited(o).includes('Corrects / completes the output'));
});

test('Exception: scanner finds an error in Service, then in Kitchen', () => {
  const engine = new Engine();
  const order = paidOrder(engine);
  engine.kitchenCheck(order.id, true);
  let o = engine.scan(order.id, 'service');
  assert.equal(o.stage, 'scan');
  o = engine.scan(order.id, 'kitchen');
  assert.equal(o.stage, 'kitchen');
  engine.kitchenCheck(order.id, true);
  assert.equal(engine.scan(order.id, 'ok').status, 'ready for delivery');
});

test('Complaint handled by an employee, only part of the order is fixed', () => {
  const engine = new Engine();
  const order = deliveredOrder(engine);
  const c = engine.submitComplaint(order.id, { customerName: 'Jana', type: 'Missing item', severity: 'Low', recurring: 'No', safety: 'No' });
  assert.equal(engine.order(order.id).status, 'complained');
  assert.equal(c.decision.handler, 'Employee');
  assert.equal(c.responsibleEmployee, 'Service');
  const r = engine.employeeResolve(c.id, false);
  assert.equal(r.status, 'resolved');
  assert.equal(engine.order(order.id).stage, 'scan');
  engine.scan(order.id, 'ok');
  engine.handOver(order.id);
  assert.equal(engine.customerAccepts(order.id).status, 'issued');
});

test('Complaint handled by an employee, the whole order is remade', () => {
  const engine = new Engine();
  const order = deliveredOrder(engine);
  const c = engine.submitComplaint(order.id, { type: 'Incorrect item', severity: 'Medium', recurring: 'No', safety: 'No' });
  engine.employeeResolve(c.id, true);
  const o = engine.order(order.id);
  assert.equal(o.status, 'in process');
  assert.equal(o.stage, 'kitchen');
  assert.equal(engine.inventory.patty.reserved, 1);
});

test('Complaint escalated to the manager (UC-03), manager gives a coupon', () => {
  const engine = new Engine();
  const order = deliveredOrder(engine);
  const c = engine.submitComplaint(order.id, { type: 'Cold food', severity: 'Low', recurring: 'No', safety: 'Yes' });
  assert.equal(c.status, 'escalated');
  assert.equal(engine.notifications.length, 1);
  const r = engine.managerResolve(c.id, 'coupon');
  assert.equal(r.status, 'resolved');
  assert.equal(r.compensation, 'Coupon');
  assert.ok(visited(engine.order(order.id)).includes('Receives a replacement'));
  assert.equal(engine.order(order.id).status, 'issued');
});

test('Complaint escalated to the manager and rejected', () => {
  const engine = new Engine();
  const order = deliveredOrder(engine);
  const c = engine.submitComplaint(order.id, { type: 'Other complaint', severity: 'High', recurring: 'No', safety: 'No' });
  const r = engine.managerResolve(c.id, 'reject');
  assert.equal(r.status, 'rejected');
  assert.ok(visited(r).includes('Customer informed of rejection'));
  assert.ok(visited(engine.order(order.id)).includes('Leaves'));
});

test('Prices change in real time and new orders use the new price', () => {
  const engine = new Engine();
  let seen = null;
  engine.on('change', (e) => { if (e.type === 'price') seen = e; });
  engine.setPrice('cola', 3);
  assert.deepEqual(seen, { type: 'price', productId: 'cola', price: 3 });
  const cart = engine.checkout([{ productId: 'cola', qty: 2 }], 'remote');
  assert.equal(cart.total, 6);
  assert.equal(cart.channel, 'remote');
});

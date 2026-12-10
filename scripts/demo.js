'use strict';
// Runs the happy path and the exception paths in the terminal: `npm run demo`
const { Engine } = require('../src/engine');

const engine = new Engine();
const show = (title, x) => {
  console.log(`\n=== ${title} ===`);
  for (const t of x.trace) console.log(`  [${t.lane.padEnd(8)}] ${t.name}${t.note ? `  (${t.note})` : ''}`);
};

// 1. Happy path
let cart = engine.checkout([{ productId: 'burger', qty: 1 }, { productId: 'cola', qty: 1 }]);
let order = engine.pay(cart.id);
engine.kitchenCheck(order.id, true);
engine.scan(order.id, 'ok');
engine.handOver(order.id);
show(`Happy path: order #${order.id}`, engine.customerAccepts(order.id));

// 2. Not enough stock -> customer modifies the order
cart = engine.checkout([{ productId: 'burger', qty: 5 }]);
cart = engine.modifyCart(cart.id, [{ productId: 'burger', qty: 2 }]);
order = engine.pay(cart.id);
show(`Exception: not enough stock, order modified (order #${order.id})`, engine.order(order.id));

// 3. Kitchen check fails, scanner finds a Service error, then complaint escalated to the manager
engine.kitchenCheck(order.id, false, 'one burger missing');
engine.kitchenCheck(order.id, true);
engine.scan(order.id, 'service');
engine.scan(order.id, 'ok');
engine.handOver(order.id);
const complaint = engine.submitComplaint(order.id, { customerName: 'Jana', type: 'Cold food', severity: 'Low', recurring: 'No', safety: 'Yes' });
engine.managerResolve(complaint.id, 'coupon');
show(`Exceptions on order #${order.id}: kitchen correction, scanner error, complaint`, engine.order(order.id));
show(`Complaint #${complaint.id} (DMN -> Manager)`, engine.complaint(complaint.id));
console.log(`\nComplaint status: ${engine.complaint(complaint.id).status}, compensation: ${engine.complaint(complaint.id).compensation}`);

'use strict';
// Process engine for the TO-BE diagram (process/to-be-process.bpmn).
// Every function below is one step (or a short chain of automatic steps) of the
// diagram. Each step writes a trace entry with the BPMN element id, so the UI can
// show and highlight exactly where in the diagram an order or complaint is.
const { EventEmitter } = require('events');
const dmn = require('./dmn');
const { SOP_COMPLAINT_HANDLING, SOP_COMPLETENESS_CHECK, seedProducts, seedInventory } = require('./seed');

// BPMN element ids, grouped by lane / pool, taken from the diagram.
const BPMN = {
  // Customer pool
  orderCreation: ['Event_03i18sn', 'Order creation', 'Customer'],
  goesToCart: ['Activity_0uuv3ko', 'Goes to the cart', 'Customer'],
  modifiesOrder: ['Activity_18z6bal', 'Modifies the order', 'Customer'],
  paysForOrder: ['Activity_1ij4mq4', 'Pays for the order', 'Customer'],
  customerReceives: ['Activity_1648yag', 'Receives the order', 'Customer'],
  customerChecks: ['Activity_0rpdomz', 'Checks the order', 'Customer'],
  customerOk: ['Gateway_05nfodi', 'Is everything OK?', 'Customer'],
  submitsComplaint: ['Activity_0wdrc4i', 'Submits a complaint', 'Customer'],
  leaves: ['Activity_0itv4t8', 'Leaves', 'Customer'],
  receivesReplacement: ['Activity_17gal0q', 'Receives a replacement', 'Customer'],
  orderAccepted: ['Event_150x99n', 'Order accepted', 'Customer'],
  // System lane
  checksInventory: ['Activity_0dqygfp', 'Checks inventory', 'System'],
  enoughStock: ['Gateway_0f5z8cj', 'Is there sufficient stock?', 'System'],
  reservesInventory: ['Activity_0b4gjfd', 'Reserves inventory', 'System'],
  notifiesCustomer: ['Activity_0ycmucr', 'Notifies the customer that the order cannot be processed', 'System'],
  scansOrder: ['Activity_19jg6fx', 'Scans the order', 'System'],
  scanOk: ['Gateway_1okpbp6', 'Is everything OK?', 'System'],
  whereError: ['Gateway_1llr3p8', 'Where is the error?', 'System'],
  updatesInventory: ['Activity_15qydf1', 'Updates ingredient inventory', 'System'],
  dbTransaction: ['Event_0ygniu6', 'Executes a database transaction', 'System'],
  // Kitchen lane
  kitchenReceives: ['Event_03m8l6q', 'Receives the order', 'Kitchen'],
  kitchenInstructions: ['Activity_1roalhm', 'Receives instructions', 'Kitchen'],
  kitchenPrepares: ['Activity_1wz3gzh', 'Prepares part of the order', 'Kitchen'],
  kitchenLabels: ['Activity_12eqfcz', 'Adds labels for the scanner', 'Kitchen'],
  kitchenChecks: ['Activity_116gult', 'Checks the output', 'Kitchen'],
  kitchenOk: ['Gateway_1gjf32m', 'Is everything OK?', 'Kitchen'],
  kitchenCorrects: ['Activity_1rkymkk', 'Corrects / completes the output', 'Kitchen'],
  // Service lane
  serviceReceives: ['Event_0fwdo2e', 'Receives the order', 'Service'],
  servicePrepares: ['Activity_199xbxf', 'Prepares part of the order', 'Service'],
  serviceLabels: ['Activity_17ckgfz', 'Adds labels for the scanner', 'Service'],
  assembly: ['Gateway_0zf0kc5', 'Assembly', 'Service'],
  serviceCorrects: ['Activity_04r941n', 'Corrects / completes the output', 'Service'],
  handsOver: ['Activity_1v5jgni', 'Hands over the order', 'Service'],
  orderHandedOver: ['Event_1naci1i', 'Order handed over', 'Service'],
  receivesComplaint: ['Activity_1mnfvuc', 'Receives the complaint', 'Service'],
  dmnTable: ['Activity_15491u8', 'DMN decision table', 'Service'],
  whoHandles: ['Gateway_1smmesn', 'Who needs to handle it?', 'Service'],
  escalates: ['Activity_125rmxp', 'Escalates the complaint', 'Service'],
  wholeRemake: ['Gateway_0irq4sq', 'Does the entire order need to be remade?', 'Service'],
  remakeOrder: ['Activity_1nn3fh7', 'Remake the order', 'Service'],
  // Manager lane
  takesOver: ['Activity_06upubb', 'Takes over the complaint', 'Manager'],
  evaluates: ['Activity_1unn2gp', 'Evaluates the complaint', 'Manager'],
  accepts: ['Gateway_0cn52vg', 'Accepts the complaint?', 'Manager'],
  rejects: ['Activity_1byz2i8', 'Rejects the complaint', 'Manager'],
  informsCustomer: ['Activity_0cjpbx4', 'Informs the customer', 'Manager'],
  informedOfRejection: ['Event_12wjw3y', 'Customer informed of rejection', 'Manager'],
  needsRemake: ['Gateway_1qa6jqn', 'Does it need to be remade?', 'Manager'],
  givesCoupon: ['Activity_1ycijil', 'Gives a coupon', 'Manager'],
  couponGiven: ['Event_1hn9jnt', 'Coupon given', 'Manager'],
};

// Statuses from the analysis (UC-01 / UC-02 and UC-03).
const ORDER_STATUS = {
  CREATED: 'created',
  IN_PROCESS: 'in process',
  READY: 'ready for delivery',
  ISSUED: 'issued',
  COMPLAINED: 'complained',
};
const COMPLAINT_STATUS = { CREATED: 'created', ESCALATED: 'escalated', RESOLVED: 'resolved', REJECTED: 'rejected' };

class ProcessError extends Error {
  constructor(message, status = 400, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

class Engine extends EventEmitter {
  constructor() {
    super();
    this.reset();
  }

  reset() {
    this.products = seedProducts();
    this.inventory = seedInventory(); // material -> { name, unit, stock, reserved }
    this.carts = new Map();
    this.orders = new Map();
    this.complaints = new Map();
    this.notifications = []; // messages to the manager (UC-03)
    this.processLog = []; // global log for the "Process" view
    this.nextCart = 1;
    this.nextOrder = 101; // number under which the customer collects the order
    this.nextComplaint = 1;
    this.emit('change', { type: 'reset' });
  }

  // ---------- helpers ----------
  step(target, key, note) {
    const [elementId, name, lane] = BPMN[key];
    const entry = { at: new Date().toISOString(), elementId, name, lane, note: note || '' };
    target.trace.push(entry);
    this.processLog.unshift({ ...entry, ref: target.ref });
    if (this.processLog.length > 300) this.processLog.pop();
    return entry;
  }

  changed(type, payload) {
    this.emit('change', { type, ...payload });
  }

  product(id) {
    const p = this.products.find((x) => x.id === id);
    if (!p) throw new ProcessError(`Unknown product "${id}"`);
    return p;
  }

  normalizeItems(items) {
    if (!Array.isArray(items) || items.length === 0) throw new ProcessError('The cart is empty.');
    const merged = new Map();
    for (const it of items) {
      const qty = Math.floor(Number(it.qty));
      if (!Number.isFinite(qty) || qty <= 0) continue;
      this.product(it.productId);
      merged.set(it.productId, (merged.get(it.productId) || 0) + qty);
    }
    if (merged.size === 0) throw new ProcessError('The cart is empty.');
    return [...merged].map(([productId, qty]) => ({ productId, qty }));
  }

  requirements(items) {
    const need = {};
    for (const { productId, qty } of items) {
      for (const [mat, amount] of Object.entries(this.product(productId).recipe)) {
        need[mat] = (need[mat] || 0) + amount * qty;
      }
    }
    return need;
  }

  available(mat) {
    const m = this.inventory[mat];
    return m.stock - m.reserved;
  }

  shortages(items) {
    const out = [];
    for (const [mat, qty] of Object.entries(this.requirements(items))) {
      const avail = this.available(mat);
      if (avail < qty) out.push({ material: mat, name: this.inventory[mat].name, needed: qty, available: avail, unit: this.inventory[mat].unit });
    }
    return out;
  }

  reserve(items) {
    const need = this.requirements(items);
    for (const [mat, qty] of Object.entries(need)) this.inventory[mat].reserved += qty;
    return need;
  }

  release(reservation) {
    for (const [mat, qty] of Object.entries(reservation || {})) this.inventory[mat].reserved -= qty;
  }

  // Which products cannot be made at all with the stock left (for the kiosk).
  productAvailability() {
    return this.products.map((p) => ({
      ...p,
      available: Object.entries(p.recipe).every(([mat, q]) => this.available(mat) >= q),
    }));
  }

  // ---------- REQ-NF-03: prices change in real time ----------
  setPrice(productId, price) {
    const p = this.product(productId);
    const value = Math.round(Number(price) * 100) / 100;
    if (!Number.isFinite(value) || value <= 0) throw new ProcessError('The price must be a positive number.');
    p.price = value;
    this.changed('price', { productId, price: value });
    return p;
  }

  setStock(material, stock) {
    const m = this.inventory[material];
    if (!m) throw new ProcessError(`Unknown material "${material}"`);
    const value = Math.floor(Number(stock));
    if (!Number.isFinite(value) || value < m.reserved) throw new ProcessError(`Stock cannot be below what is reserved (${m.reserved}).`);
    m.stock = value;
    this.changed('stock', { material });
    return m;
  }

  // ---------- UC-01: Create an order ----------
  // Start event "Order creation" + "Goes to the cart" -> System "Checks inventory".
  checkout(items, channel = 'kiosk') {
    const cart = {
      ref: `cart-${this.nextCart}`,
      id: this.nextCart++,
      channel: channel === 'remote' ? 'remote' : 'kiosk',
      items: [],
      state: 'new',
      reservation: null,
      shortages: [],
      trace: [],
    };
    this.carts.set(cart.id, cart);
    this.step(cart, 'orderCreation', `Channel: ${cart.channel}`);
    this.step(cart, 'goesToCart');
    return this.checkStock(cart, this.normalizeItems(items));
  }

  // "Modifies the order" -> back to "Checks inventory" (REQ-F-02)
  modifyCart(cartId, items) {
    const cart = this.cart(cartId);
    if (cart.state === 'paid') throw new ProcessError('This order has already been paid.');
    this.release(cart.reservation);
    cart.reservation = null;
    this.step(cart, 'modifiesOrder');
    return this.checkStock(cart, this.normalizeItems(items));
  }

  checkStock(cart, items) {
    cart.items = items;
    this.step(cart, 'checksInventory', 'Inventory records read');
    const missing = this.shortages(items);
    if (missing.length) {
      // REQ-F-14 + REQ-F-01: not accepted, customer notified and asked to modify the order.
      this.step(cart, 'enoughStock', 'No');
      this.step(cart, 'notifiesCustomer', missing.map((m) => `${m.name}: need ${m.needed}, have ${m.available}`).join('; '));
      cart.state = 'needs-modification';
      cart.shortages = missing;
    } else {
      // REQ-F-04 + REQ-F-05: stock checked before payment, then reserved.
      this.step(cart, 'enoughStock', 'Yes');
      cart.reservation = this.reserve(items);
      this.step(cart, 'reservesInventory', 'Payment request sent to the customer');
      cart.state = 'awaiting-payment';
      cart.shortages = [];
    }
    cart.total = this.priceOf(items);
    this.changed('cart', { cartId: cart.id });
    return this.cartView(cart);
  }

  cancelCart(cartId) {
    const cart = this.cart(cartId);
    if (cart.state === 'paid') throw new ProcessError('This order has already been paid.');
    this.release(cart.reservation);
    cart.reservation = null;
    cart.state = 'cancelled';
    this.changed('cart', { cartId: cart.id });
    return this.cartView(cart);
  }

  priceOf(items) {
    return Math.round(items.reduce((s, it) => s + this.product(it.productId).price * it.qty, 0) * 100) / 100;
  }

  // REQ-F-03 "Pays for the order" -> the order entity is created and sent to Kitchen and Service.
  pay(cartId) {
    const cart = this.cart(cartId);
    if (cart.state !== 'awaiting-payment') {
      throw new ProcessError(cart.state === 'needs-modification'
        ? 'Not enough stock. Please modify the order first.'
        : `This cart cannot be paid (state: ${cart.state}).`, 409);
    }
    this.step(cart, 'paysForOrder', `Paid ${cart.total.toFixed(2)}`);
    cart.state = 'paid';
    const lines = cart.items.map(({ productId, qty }) => {
      const p = this.product(productId);
      return { productId, name: p.name, qty, unitPrice: p.price, station: p.station };
    });
    const order = {
      ref: `order-${this.nextOrder}`,
      id: this.nextOrder++,
      channel: cart.channel,
      items: lines,
      price: Math.round(lines.reduce((s, l) => s + l.unitPrice * l.qty, 0) * 100) / 100,
      createdAt: new Date().toISOString(),
      completedAt: null,
      status: ORDER_STATUS.CREATED,
      reservation: cart.reservation,
      kitchen: null,
      service: null,
      lastScan: null,
      complaintId: null,
      trace: [...cart.trace],
    };
    cart.orderId = order.id;
    this.orders.set(order.id, order);
    this.sendToProduction(order, 'new');
    this.changed('order', { orderId: order.id });
    return this.orderView(order);
  }

  // Message "Payment request" -> start events "Receives the order" in Kitchen and Service.
  // Acceptance criterion of UC-01: status goes from "created" to "in process".
  sendToProduction(order, mode) {
    const kitchenItems = order.items.filter((l) => l.station === 'kitchen');
    const serviceItems = order.items.filter((l) => l.station === 'service');
    if (mode === 'new') {
      this.step(order, 'kitchenReceives');
      this.step(order, 'serviceReceives');
      this.step(order, 'kitchenInstructions', kitchenItems.map((l) => `${l.qty}x ${l.name}`).join(', ') || 'nothing for the kitchen');
    } else {
      this.step(order, 'remakeOrder', 'Whole order goes back to Kitchen and Service');
    }
    order.status = ORDER_STATUS.IN_PROCESS;
    // Kitchen branch: prepares, labels, then waits at "Checks the output" (human step).
    if (kitchenItems.length) {
      this.step(order, 'kitchenPrepares');
      this.step(order, 'kitchenLabels');
      order.kitchen = { state: 'checking', corrections: 0 };
    } else {
      order.kitchen = { state: 'done', corrections: 0 };
    }
    // Service branch: prepares its part (drinks, desserts) and labels it.
    if (serviceItems.length) {
      this.step(order, 'servicePrepares', serviceItems.map((l) => `${l.qty}x ${l.name}`).join(', '));
      this.step(order, 'serviceLabels');
    }
    order.service = { state: 'done' };
    this.tryAssembly(order);
  }

  // ---------- Kitchen: REQ-F-10 "Checks the output" ----------
  kitchenCheck(orderId, ok, note) {
    const order = this.order(orderId);
    if (!order.kitchen || order.kitchen.state !== 'checking') throw new ProcessError('The kitchen is not checking this order now.', 409);
    this.step(order, 'kitchenChecks', `Using SOP: Completeness check${note ? ` (${note})` : ''}`);
    if (ok) {
      this.step(order, 'kitchenOk', 'Yes');
      order.kitchen.state = 'done';
      this.tryAssembly(order);
    } else {
      this.step(order, 'kitchenOk', 'No');
      this.step(order, 'kitchenCorrects', note || 'Output corrected / completed');
      order.kitchen.corrections += 1;
      order.kitchen.state = 'checking'; // back to "Checks the output"
    }
    this.changed('order', { orderId: order.id });
    return this.orderView(order);
  }

  tryAssembly(order) {
    if (order.kitchen?.state === 'done' && order.service?.state === 'done') {
      this.step(order, 'assembly', 'Kitchen and Service parts joined');
      order.stage = 'scan';
    } else {
      order.stage = 'kitchen';
    }
  }

  // ---------- System: REQ-F-07 "Scans the order" ----------
  // result: 'ok' | 'kitchen' | 'service'  (where the scanner found the error)
  scan(orderId, result = 'ok') {
    const order = this.order(orderId);
    if (order.stage !== 'scan') throw new ProcessError('This order is not waiting for the scanner.', 409);
    this.step(order, 'scansOrder', 'Labels compared with the order (SOP: Completeness check)');
    order.lastScan = { result, at: new Date().toISOString() };
    if (result === 'ok') {
      this.step(order, 'scanOk', 'Yes');
      order.status = ORDER_STATUS.READY; // shown on the pick-up board
      order.stage = 'handover';
    } else if (result === 'service') {
      this.step(order, 'scanOk', 'No');
      this.step(order, 'whereError', 'Service');
      this.step(order, 'serviceCorrects', 'Missing / wrong item replaced at the counter');
      order.stage = 'scan'; // back to the scanner
    } else if (result === 'kitchen') {
      this.step(order, 'scanOk', 'No');
      this.step(order, 'whereError', 'Kitchen');
      order.kitchen = { state: 'checking', corrections: (order.kitchen?.corrections || 0) };
      order.stage = 'kitchen'; // back to "Checks the output"
    } else {
      throw new ProcessError('Unknown scan result.');
    }
    this.changed('order', { orderId: order.id });
    return this.orderView(order);
  }

  // ---------- UC-02: Order issuance ----------
  handOver(orderId) {
    const order = this.order(orderId);
    if (order.stage !== 'handover') throw new ProcessError('The order is not ready for delivery.', 409);
    this.step(order, 'handsOver');
    this.step(order, 'orderHandedOver');
    order.status = ORDER_STATUS.ISSUED;
    order.stage = 'customer-check';
    // REQ-F-06: reserved materials are written off the stock after each order.
    if (order.reservation) {
      for (const [mat, qty] of Object.entries(order.reservation)) {
        this.inventory[mat].reserved -= qty;
        this.inventory[mat].stock -= qty;
      }
      this.step(order, 'updatesInventory', Object.entries(order.reservation).map(([m, q]) => `${this.inventory[m].name} -${q}`).join(', '));
      order.reservation = null;
      this.step(order, 'dbTransaction');
    }
    this.step(order, 'customerReceives');
    this.changed('order', { orderId: order.id });
    return this.orderView(order);
  }

  // Customer "Checks the order" -> "Is everything OK?"
  customerAccepts(orderId) {
    const order = this.order(orderId);
    if (order.stage !== 'customer-check') throw new ProcessError('The customer does not have this order in hand.', 409);
    this.step(order, 'customerChecks');
    this.step(order, 'customerOk', 'Yes');
    this.step(order, 'orderAccepted');
    order.stage = 'closed';
    order.completedAt = new Date().toISOString();
    this.changed('order', { orderId: order.id });
    return this.orderView(order);
  }

  // ---------- Complaint (exception path) ----------
  // Customer "Submits a complaint" -> Service "Receives the complaint" -> DMN decision table.
  submitComplaint(orderId, input) {
    const order = this.order(orderId);
    if (order.stage !== 'customer-check') throw new ProcessError('A complaint can be filed only after the order was handed over.', 409);
    const facts = {
      type: input.type,
      severity: input.severity,
      recurring: input.recurring,
      safety: input.safety,
    };
    const allowed = {
      type: ['Missing item', 'Incorrect item', 'Cold food', 'Other complaint'],
      severity: ['Low', 'Medium', 'High'],
      recurring: ['Yes', 'No'],
      safety: ['Yes', 'No'],
    };
    for (const [k, vals] of Object.entries(allowed)) {
      if (!vals.includes(facts[k])) throw new ProcessError(`"${k}" must be one of: ${vals.join(', ')}`);
    }
    const customerName = String(input.customerName || '').trim() || 'Anonymous customer';

    this.step(order, 'customerChecks');
    this.step(order, 'customerOk', 'No');
    this.step(order, 'submitsComplaint', facts.type);
    order.status = ORDER_STATUS.COMPLAINED;

    const complaint = {
      ref: `complaint-${this.nextComplaint}`,
      id: this.nextComplaint++,
      orderId: order.id,
      customerName,
      subject: facts.type,
      description: String(input.description || '').trim(),
      facts,
      responsibleEmployee: null,
      createdAt: new Date().toISOString(),
      completedAt: null,
      status: COMPLAINT_STATUS.CREATED,
      compensation: null,
      decision: null,
      stage: null,
      trace: [],
    };
    order.complaintId = complaint.id;
    this.complaints.set(complaint.id, complaint);
    this.step(complaint, 'receivesComplaint', `Order #${order.id}, ${customerName}`);

    // REQ-F-08: business rule task decides who handles the complaint.
    const decision = dmn.evaluate(facts);
    complaint.decision = decision;
    complaint.responsibleEmployee = decision.responsibility;
    this.step(complaint, 'dmnTable', decision.matched
      ? `Rule ${decision.rule.number}: ${decision.resolutionMethod} / ${decision.responsibility}`
      : 'No rule matched, sent to the manager');
    this.step(complaint, 'whoHandles', decision.handler);

    if (decision.handler === 'Manager') {
      // UC-03: status "escalated" and a notification to the manager.
      this.step(complaint, 'escalates', 'Notification sent to the manager');
      complaint.status = COMPLAINT_STATUS.ESCALATED;
      complaint.stage = 'manager';
      this.notifications.unshift({
        at: new Date().toISOString(),
        complaintId: complaint.id,
        text: `Complaint #${complaint.id} (order #${order.id}) was escalated to you: ${decision.resolutionMethod}.`,
        read: false,
      });
      order.stage = 'complaint';
    } else {
      complaint.stage = 'employee';
      order.stage = 'complaint';
    }
    this.changed('complaint', { complaintId: complaint.id, orderId: order.id });
    return this.complaintView(complaint);
  }

  // Employee branch: "Does the entire order need to be remade?" (REQ-F-12)
  employeeResolve(complaintId, wholeOrder) {
    const complaint = this.complaint(complaintId);
    if (complaint.stage !== 'employee') throw new ProcessError('This complaint is not handled by an employee.', 409);
    const order = this.order(complaint.orderId);
    this.step(complaint, 'wholeRemake', wholeOrder ? 'Yes' : 'No');
    if (wholeOrder) {
      this.remake(order, complaint);
    } else {
      // "No": only the faulty part is fixed and the order goes back to the scanner.
      this.step(order, 'serviceCorrects', `Complaint #${complaint.id}: ${complaint.decision.resolutionMethod}`);
      order.status = ORDER_STATUS.IN_PROCESS;
      order.stage = 'scan';
    }
    this.closeComplaint(complaint, COMPLAINT_STATUS.RESOLVED, wholeOrder ? 'Whole order remade' : complaint.decision.resolutionMethod);
    this.changed('complaint', { complaintId: complaint.id, orderId: order.id });
    return this.complaintView(complaint);
  }

  // Manager lane: takes over, evaluates using "SOP: Complaint handling" (REQ-F-09).
  // decision: 'reject' | 'remake' | 'coupon'
  managerResolve(complaintId, decision, note) {
    const complaint = this.complaint(complaintId);
    if (complaint.stage !== 'manager') throw new ProcessError('This complaint is not waiting for the manager.', 409);
    if (!['reject', 'remake', 'coupon'].includes(decision)) throw new ProcessError('Decision must be reject, remake or coupon.');
    const order = this.order(complaint.orderId);
    this.step(complaint, 'takesOver');
    this.step(complaint, 'evaluates', `Using SOP: Complaint handling${note ? ` (${note})` : ''}`);
    this.notifications.forEach((n) => { if (n.complaintId === complaint.id) n.read = true; });

    if (decision === 'reject') {
      this.step(complaint, 'accepts', 'No');
      this.step(complaint, 'rejects');
      this.step(complaint, 'informsCustomer');
      this.step(complaint, 'informedOfRejection');
      this.step(order, 'leaves', 'Customer informed of rejection');
      this.closeOrder(order);
      this.closeComplaint(complaint, COMPLAINT_STATUS.REJECTED, 'None');
    } else {
      this.step(complaint, 'accepts', 'Yes');
      if (decision === 'remake') {
        this.step(complaint, 'needsRemake', 'Yes');
        this.remake(order, complaint);
        this.closeComplaint(complaint, COMPLAINT_STATUS.RESOLVED, 'Whole order remade');
      } else {
        this.step(complaint, 'needsRemake', 'No');
        this.step(complaint, 'givesCoupon');
        this.step(complaint, 'couponGiven');
        this.step(order, 'receivesReplacement', 'Coupon');
        this.closeOrder(order);
        this.closeComplaint(complaint, COMPLAINT_STATUS.RESOLVED, 'Coupon');
      }
    }
    this.changed('complaint', { complaintId: complaint.id, orderId: order.id });
    return this.complaintView(complaint);
  }

  // "Remake the order": new materials are checked and reserved again.
  remake(order, complaint) {
    const items = order.items.map(({ productId, qty }) => ({ productId, qty }));
    const missing = this.shortages(items);
    if (missing.length) {
      throw new ProcessError(
        `Not enough stock to remake the order (${missing.map((m) => m.name).join(', ')}). Choose another solution.`,
        409,
        missing,
      );
    }
    order.reservation = this.reserve(items);
    this.step(complaint, 'remakeOrder', `Order #${order.id} goes back to Kitchen and Service`);
    this.sendToProduction(order, 'remake');
  }

  closeOrder(order) {
    order.status = ORDER_STATUS.ISSUED;
    order.stage = 'closed';
    order.completedAt = new Date().toISOString();
    this.step(order, 'orderAccepted');
  }

  closeComplaint(complaint, status, compensation) {
    complaint.status = status;
    complaint.compensation = compensation;
    complaint.completedAt = new Date().toISOString();
    complaint.stage = 'closed';
  }

  // ---------- lookups and views ----------
  cart(id) {
    const c = this.carts.get(Number(id));
    if (!c) throw new ProcessError('Cart not found', 404);
    return c;
  }

  order(id) {
    const o = this.orders.get(Number(id));
    if (!o) throw new ProcessError('Order not found', 404);
    return o;
  }

  complaint(id) {
    const c = this.complaints.get(Number(id));
    if (!c) throw new ProcessError('Complaint not found', 404);
    return c;
  }

  cartView(cart) {
    const { reservation, ...rest } = cart;
    return {
      ...rest,
      lines: cart.items.map(({ productId, qty }) => {
        const p = this.product(productId);
        return { productId, name: p.name, qty, unitPrice: p.price };
      }),
      reserved: reservation,
    };
  }

  orderView(order) {
    return { ...order };
  }

  complaintView(c) {
    return { ...c };
  }

  snapshot() {
    return {
      products: this.productAvailability(),
      inventory: Object.entries(this.inventory).map(([id, m]) => ({ id, ...m, available: m.stock - m.reserved })),
      orders: [...this.orders.values()].map((o) => this.orderView(o)).reverse(),
      complaints: [...this.complaints.values()].map((c) => this.complaintView(c)).reverse(),
      notifications: this.notifications,
      log: this.processLog.slice(0, 80),
      sop: { complaintHandling: SOP_COMPLAINT_HANDLING, completenessCheck: SOP_COMPLETENESS_CHECK },
    };
  }
}

module.exports = { Engine, ProcessError, BPMN, ORDER_STATUS, COMPLAINT_STATUS };

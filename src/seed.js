'use strict';
// Demo data: menu, recipes (raw materials per product) and starting stock.
// Beef patties are kept low on purpose so the "not enough stock" exception is easy to show.

function seedProducts() {
  return [
    { id: 'burger', name: 'Classic burger', price: 5.9, station: 'kitchen', emoji: '🍔', recipe: { bun: 1, patty: 1, lettuce: 1 } },
    { id: 'cheeseburger', name: 'Cheeseburger', price: 6.5, station: 'kitchen', emoji: '🧀', recipe: { bun: 1, patty: 1, cheese: 1 } },
    { id: 'wrap', name: 'Veggie wrap', price: 5.2, station: 'kitchen', emoji: '🌯', recipe: { tortilla: 1, lettuce: 2, cheese: 1 } },
    { id: 'fries', name: 'Fries', price: 2.9, station: 'kitchen', emoji: '🍟', recipe: { potatoes: 1 } },
    { id: 'cola', name: 'Cola', price: 2.2, station: 'service', emoji: '🥤', recipe: { cola: 1, cup: 1 } },
    { id: 'lemonade', name: 'Lemonade', price: 2.5, station: 'service', emoji: '🍋', recipe: { lemonade: 1, cup: 1 } },
    { id: 'icecream', name: 'Ice cream', price: 2.4, station: 'service', emoji: '🍦', recipe: { icecream: 1, cup: 1 } },
  ];
}

function seedInventory() {
  return {
    bun: { name: 'Burger buns', unit: 'pcs', stock: 20, reserved: 0 },
    patty: { name: 'Beef patties', unit: 'pcs', stock: 4, reserved: 0 },
    cheese: { name: 'Cheese slices', unit: 'pcs', stock: 20, reserved: 0 },
    lettuce: { name: 'Lettuce portions', unit: 'pcs', stock: 30, reserved: 0 },
    tortilla: { name: 'Tortillas', unit: 'pcs', stock: 10, reserved: 0 },
    potatoes: { name: 'Fries portions', unit: 'portions', stock: 25, reserved: 0 },
    cola: { name: 'Cola syrup', unit: 'portions', stock: 30, reserved: 0 },
    lemonade: { name: 'Lemonade', unit: 'portions', stock: 2, reserved: 0 },
    icecream: { name: 'Ice cream mix', unit: 'portions', stock: 15, reserved: 0 },
    cup: { name: 'Cups', unit: 'pcs', stock: 40, reserved: 0 },
  };
}

// Data objects referenced in the diagram.
const SOP_COMPLETENESS_CHECK = [
  'Every item of the order is present and matches the receipt.',
  'Every item carries a scanner label.',
  'Hot food is hot, cold drinks are cold.',
  'Packaging is closed and clean.',
];

const SOP_COMPLAINT_HANDLING = [
  'Listen to the customer and record the complaint (type, severity, recurring, safety).',
  'Safety issue: stop the service of the affected item and resolve the cause first.',
  'Justified complaint: remake the order, or give a coupon if a remake makes no sense.',
  'Unjustified complaint: reject it politely and explain why.',
  'Always inform the customer of the outcome.',
];

module.exports = { seedProducts, seedInventory, SOP_COMPLETENESS_CHECK, SOP_COMPLAINT_HANDLING };

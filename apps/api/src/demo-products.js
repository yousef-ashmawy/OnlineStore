// Illustrative merchandise for an explicitly enabled local demo only.
const placeholder = 'https://placehold.co/600x600/png?text=Demo+product'
const entries = [
  ['toys', 'Wooden building blocks set', 399],
  ['groceries', 'Everyday pantry assortment', 249],
  ['baby', 'Baby cotton essentials set', 449],
  ['health', 'Reusable water bottle', 299],
  ['automotive', 'Car interior organizer', 349],
  ['books', 'Illustrated activity book', 199],
  ['stationery', 'Notebook and pen set', 179],
  ['pet-supplies', 'Pet feeding bowl', 199],
  ['gaming', 'Gaming controller stand', 299],
  ['travel', 'Travel packing organizers', 399]
]
export const demoProducts = entries.map(([category, name, egpPrice]) => ({
  id: `demo-${category}`, name, brand: 'Demo', category, price: 1, egpPrice,
  egyptVatBps: 1400, oldPrice: null, rating: 0, reviews: 0, badge: 'SAMPLE',
  color: '#e8edf3', image: placeholder, demo: true
}))

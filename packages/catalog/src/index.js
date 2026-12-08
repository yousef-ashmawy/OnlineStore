export const categories = [
  { id: 'all', label: 'All departments', icon: '✦' },
  { id: 'electronics', label: 'Electronics', icon: '⌁' },
  { id: 'fashion', label: 'Fashion', icon: '◈' },
  { id: 'home', label: 'Home & kitchen', icon: '⌂' },
  { id: 'beauty', label: 'Beauty', icon: '✿' },
  { id: 'sports', label: 'Sports & outdoors', icon: '◉' },
  { id: 'toys', label: 'Toys & games', icon: '▧' },
  { id: 'groceries', label: 'Groceries', icon: '◌' },
  { id: 'baby', label: 'Baby & maternity', icon: '♡' },
  { id: 'health', label: 'Health & wellness', icon: '✚' },
  { id: 'automotive', label: 'Automotive', icon: '◒' },
  { id: 'books', label: 'Books', icon: '▤' },
  { id: 'stationery', label: 'Stationery', icon: '✎' },
  { id: 'pet-supplies', label: 'Pet supplies', icon: '♧' },
  { id: 'gaming', label: 'Gaming', icon: '◇' },
  { id: 'travel', label: 'Travel & luggage', icon: '▣' },
]

export const products = [
  { id: 'p1', name: 'Wireless noise-cancelling headphones', brand: 'Soundcore', category: 'electronics', price: 349, oldPrice: 499, rating: 4.8, reviews: 1284, badge: 'BESTSELLER', color: '#dcebea', emoji: '🎧', image: 'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?auto=format&fit=crop&w=800&q=85' },
  { id: 'p2', name: 'Everyday leather crossbody bag', brand: 'Studio Edit', category: 'fashion', price: 189, oldPrice: 260, rating: 4.6, reviews: 326, badge: '−27%', color: '#f0dfd2', emoji: '👜', image: 'https://images.unsplash.com/photo-1548036328-c9fa89d128fa?auto=format&fit=crop&w=800&q=85' },
  { id: 'p3', name: 'Ceramic pour-over coffee set', brand: 'Brew & Co.', category: 'home', price: 129, oldPrice: 169, rating: 4.9, reviews: 204, badge: 'TOP RATED', color: '#e9e4d9', emoji: '☕', image: 'https://images.unsplash.com/photo-1495474472287-4d71bcdd2085?auto=format&fit=crop&w=800&q=85' },
  { id: 'p4', name: 'Vitamin C brightening serum', brand: 'The Ordinary', category: 'beauty', price: 78, oldPrice: null, rating: 4.7, reviews: 2150, badge: 'ZANQELA PICK', color: '#f5e7ce', emoji: '✨', image: 'https://images.unsplash.com/photo-1608248543803-ba4f8c70ae0b?auto=format&fit=crop&w=800&q=85' },
  { id: 'p5', name: 'Lightweight everyday running shoes', brand: 'On Running', category: 'sports', price: 525, oldPrice: 650, rating: 4.7, reviews: 893, badge: '−19%', color: '#dfe8ee', emoji: '👟', image: 'https://images.unsplash.com/photo-1542291026-7eec264c27ff?auto=format&fit=crop&w=800&q=85' },
  { id: 'p6', name: 'Instant camera with colour film', brand: 'Fujifilm', category: 'electronics', price: 429, oldPrice: 549, rating: 4.5, reviews: 671, badge: 'TRENDING', color: '#f1deda', emoji: '📷', image: 'https://images.unsplash.com/photo-1516035069371-29a1b244cc32?auto=format&fit=crop&w=800&q=85' },
  { id: 'p7', name: 'Linen blend relaxed-fit shirt', brand: 'Mango', category: 'fashion', price: 159, oldPrice: 220, rating: 4.4, reviews: 184, badge: '−28%', color: '#e4e7dc', emoji: '👕', image: 'https://images.unsplash.com/photo-1598033129183-c4f50c736f10?auto=format&fit=crop&w=800&q=85' },
  { id: 'p8', name: 'Cloud-soft cotton bedding set', brand: 'Casa Living', category: 'home', price: 279, oldPrice: 349, rating: 4.8, reviews: 459, badge: 'ZANQELA PICK', color: '#e9e7e2', emoji: '🛏️', image: 'https://images.unsplash.com/photo-1631049307264-da0ec9d70304?auto=format&fit=crop&w=800&q=85' },
]

export const formatPrice = (price) => `AED ${price.toLocaleString('en-AE')}`

export { arabicCategories, arabicDemoNames, arabicMessages } from './arabic.js'
export { relatedProducts, productDescription, productSpecifications } from './product-details.js'
export { normalizeSearch, matchesProductSearch, productSearchScore } from './search.js'
export { heroSlides } from './hero-slides.js'
export { safeTrackingUrl } from './tracking-url.js'
export { sellerShipmentPresentation } from './seller-shipment-presentation.js'
export { orderProgress } from './order-progress.js'
export { orderReceipt } from './order-receipt.js'
export { formatEgyptPrice } from './egypt-price.js'
export { parseCatalogPrice, catalogPriceRange, matchesStoreFilters, sortCatalogProducts } from './catalog-controls.js'
export { MAX_COMPARE_PRODUCTS, reconcileCompareIds, toggleCompareProduct, comparisonProducts } from './compare.js'


export interface Collection {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  image: string;
  aspectRatio: string;
  tag: string;
  itemCount: number;
}

export interface ProductSpecification {
  label: string;
  value: string;
}

export type JewelleryMaterialCategory = 'gold' | 'silver' | 'diamond';

export type JewelleryCategorySlug = 'earrings' | 'necklaces' | 'rings' | 'bracelets' | 'bangles' | 'pendants';

export interface Product {
  id: string;
  title: string;
  category: string;
  categorySlug?: JewelleryCategorySlug;
  materialCategory?: JewelleryMaterialCategory;
  priceINR: number;
  formattedPrice: string;
  material: string;
  gemstone: string;
  karat: string;
  image: string;
  secondaryImage?: string;
  gallery?: string[];
  description: string;
  longDescription?: string;
  specifications?: ProductSpecification[];
  availableSizes?: string[];
  careInstructions?: string[];
  isEditorial?: boolean;
  editorialTag?: string;
  isEditorialChoice?: boolean;
  layoutVariant?: 'featured-wide' | 'tall-editorial' | 'compact-offset' | 'panoramic';
  subCategory?: string;
  badge?: 'New Arrival' | 'Bestseller' | 'Pièce Unique' | 'Limited Edition';
  availability?: 'In Stock' | 'Available in Salon' | 'Made to Order';
  stock?: number | null;
  stockQuantity?: number | null;
  inStock?: boolean;
  inventoryConfigured?: boolean;
  inventorySetupRequired?: boolean;
  isActive?: boolean;
  relatedProductIds?: string[];
}

export interface AtelierStory {
  title: string;
  subtitle: string;
  paragraphs: string[];
  quote: string;
  quoteAuthor: string;
  archivalYear: string;
  mainImage: string;
  craftImage: string;
}

export interface CategoryShortcut {
  id: string;
  name: string;
  filterType: string;
  image: string;
  tagline: string;
}

export interface CategoryHero {
  title: string;
  subtitle: string;
  kicker: string;
  description: string;
  image: string;
  mobileImage?: string;
  badgeText: string;
  curationLabel: string;
}

export interface CategoryPageData {
  slug: string;
  hero: CategoryHero;
  shortcuts: CategoryShortcut[];
  products: Product[];
  relatedProducts: Product[];
  editorialSection?: {
    title: string;
    subtitle: string;
    description: string;
    quote?: string;
    image: string;
    badge: string;
  };
}
export interface AdminCategory {
  _id?: string;
  name: string;
  slug: JewelleryCategorySlug;
  isActive: boolean;

  hero: CategoryHero;

  shortcuts: CategoryShortcut[];

  editorialSection?: {
    title: string;
    subtitle: string;
    description: string;
    quote: string;
    image: string;
    badge: string;
  };
}

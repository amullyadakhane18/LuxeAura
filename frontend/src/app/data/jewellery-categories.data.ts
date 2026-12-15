import { CategoryPageData } from '../models/jewellery.model';

export const CATEGORY_DATA: Record<'earrings' | 'necklaces' | 'rings', CategoryPageData> = {
  earrings: {
    slug: 'earrings',
    hero: {
      title: 'The Earring Edit',
      subtitle: 'Sculpted in 22K Gold & Natural Gemstones',
      kicker: 'HAUTE JOAILLERIE · ARCHIVE 2026',
      description: 'Discover timeless designs that add a touch of elegance to every moment.',
      image: 'https://images.pexels.com/photos/6924156/pexels-photo-6924156.jpeg?auto=compress&cs=tinysrgb&w=1600',
      badgeText: 'THE EDITORIAL CURATION',
      curationLabel: 'Curated by Master Gemologist Gayatri Devi'
    },
    shortcuts: [
      {
        id: 'studs',
        name: 'Stud Earrings',
        filterType: 'Stud Earrings',
        image: 'https://images.unsplash.com/photo-1535632066927-ab7c9ab60908?auto=format&fit=crop&w=600&q=80',
        tagline: 'Refined Everyday Solitaires'
      },
      {
        id: 'hoops',
        name: 'Hoop Earrings',
        filterType: 'Hoop Earrings',
        image: 'https://images.unsplash.com/photo-1632525232786-376be8c06eea?auto=format&fit=crop&w=600&q=80',
        tagline: 'Sculptural Gold Huggies'
      },
      {
        id: 'drops',
        name: 'Drop Earrings',
        filterType: 'Drop Earrings',
        image: 'https://images.unsplash.com/photo-1630019852942-f89202989a59?auto=format&fit=crop&w=600&q=80',
        tagline: 'Cascading Emerald & Pearl Beryls'
      },
      {
        id: 'statement',
        name: 'Statement Earrings',
        filterType: 'Statement Earrings',
        image: 'https://images.pexels.com/photos/1413420/pexels-photo-1413420.jpeg?auto=compress&cs=tinysrgb&w=600',
        tagline: 'Imperial Polki Chandbalis'
      }
    ],
    products: [],
    relatedProducts: [],
    editorialSection: {
      title: 'Artistry in Motion',
      subtitle: 'Balanced Weight, Seamless Drape',
      description: 'Every pair of LuxeAura earrings is calibrated by hand for effortless wear—from whisper-light solitaire studs to ceremonial Polki chandbalis.',
      quote: 'Earrings frame the light of every expression.',
      image: 'https://images.pexels.com/photos/6924156/pexels-photo-6924156.jpeg?auto=compress&cs=tinysrgb&w=1200',
      badge: 'ATELIER CRAFT'
    }
  },

  necklaces: {
    slug: 'necklaces',
    hero: {
      title: 'Necklaces & Pendants',
      subtitle: 'Royal Torque Haslis, Rivière Collars & Uncut Polki Suites',
      kicker: 'HAUTE JOAILLERIE · ARCHIVE 2026',
      description: 'Architectural silhouettes crafted in 22K hallmarked gold, platinum, and rare natural gemstones.',
      image: 'https://images.unsplash.com/photo-1598560917505-59a3ad559071?auto=format&fit=crop&w=1600&q=85',
      badgeText: 'THE ROYAL NECKLACE VAULT',
      curationLabel: 'Curated by Master Gemologist Gayatri Devi'
    },
    shortcuts: [
      {
        id: 'chokers',
        name: 'Chokers & Haslis',
        filterType: 'Chokers & Haslis',
        image: 'https://images.unsplash.com/photo-1598560917505-59a3ad559071?auto=format&fit=crop&w=600&q=80',
        tagline: 'Sculpted 22K Collar Silhouettes'
      },
      {
        id: 'statement-necklaces',
        name: 'Statement Necklaces',
        filterType: 'Statement Necklaces',
        image: 'https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?auto=format&fit=crop&w=600&q=80',
        tagline: 'Bridal Jadau & Emerald Suites'
      },
      {
        id: 'diamond-collars',
        name: 'Diamond Collars',
        filterType: 'Diamond Collars',
        image: 'https://images.pexels.com/photos/20838859/pexels-photo-20838859/free-photo-of-woman-in-diamond-necklace.jpeg?auto=compress&cs=tinysrgb&w=600',
        tagline: 'GIA Certified Rivière Lines'
      },
      {
        id: 'chains',
        name: 'Chains & Layers',
        filterType: 'Chains',
        image: 'https://images.pexels.com/photos/8688582/pexels-photo-8688582.jpeg?auto=compress&cs=tinysrgb&w=600',
        tagline: 'Hand-Woven Everyday Gold & Silver'
      }
    ],
    products: [],
    relatedProducts: [],
    editorialSection: {
      title: 'The Architecture of the Collar',
      subtitle: 'Eighth-Generation Jaipur Goldsmithing',
      description: 'Each necklace is articulated link by link to contour naturally to the collarbone, balancing heritage Jadau stonework with contemporary poise.',
      quote: 'A great necklace does not sit upon the skin; it belongs to it.',
      image: 'https://images.unsplash.com/photo-1598560917505-59a3ad559071?auto=format&fit=crop&w=1200&q=85',
      badge: 'PROVENANCE ARCHIVE'
    }
  },

  rings: {
    slug: 'rings',
    hero: {
      title: 'The Art of Adornment · Rings',
      subtitle: 'GIA Certified Solitaires, Mirror Polki & Sculptural Bands',
      kicker: 'HAUTE JOAILLERIE · ARCHIVE 2026',
      description: 'Intimate emblems of devotion and personal legacy, set in Platinum 950, 18K White Gold, and 22K Pure Gold.',
      image: 'https://images.unsplash.com/photo-1605100804763-247f67b3557e?auto=format&fit=crop&w=1600&q=85',
      badgeText: 'SOLITAIRES & COCKTAIL RINGS',
      curationLabel: 'Triple Excellent Cuts · Conflict-Free Provenance'
    },
    shortcuts: [
      {
        id: 'solitaires',
        name: 'Solitaire Rings',
        filterType: 'Solitaire Rings',
        image: 'https://images.unsplash.com/photo-1605100804763-247f67b3557e?auto=format&fit=crop&w=600&q=80',
        tagline: 'GIA Certified Cushion & Oval'
      },
      {
        id: 'cocktail',
        name: 'Cocktail Rings',
        filterType: 'Cocktail Rings',
        image: 'https://images.pexels.com/photos/17261921/pexels-photo-17261921.jpeg?auto=compress&cs=tinysrgb&w=600',
        tagline: 'Uncut Polki & Coloured Gemstones'
      },
      {
        id: 'bands',
        name: 'Eternity & Bands',
        filterType: 'Bands',
        image: 'https://images.pexels.com/photos/30377038/pexels-photo-30377038.jpeg?auto=compress&cs=tinysrgb&w=600',
        tagline: 'Fluted Gold & 925 Silver Bands'
      }
    ],
    products: [],
    relatedProducts: [],
    editorialSection: {
      title: 'Light Captured in Miniature',
      subtitle: 'Precision Setting · Lifetime Provenance',
      description: 'Our master stone-setters craft gossamer prongs and bezel mounts that maximize light return while protecting every facet for generations.',
      quote: 'A ring is the one jewel you witness in motion every hour of the day.',
      image: 'https://images.unsplash.com/photo-1605100804763-247f67b3557e?auto=format&fit=crop&w=1200&q=85',
      badge: 'GIA VAULT'
    }
  }
};

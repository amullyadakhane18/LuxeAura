import { CategoryPageData } from '../models/jewellery.model';

export const MATERIAL_DATA: Record<'gold' | 'silver' | 'diamond', CategoryPageData> = {
  gold: {
    slug: 'gold',
    hero: {
      title: 'Imperial Gold Collection',
      subtitle: '22K Hand-Hammered Gold, Temple Geometry & Royal Jadau Silhouettes',
      kicker: 'HAUTE JOAILLERIE · ARCHIVE 2026',
      description: 'Step into the golden legacy of Indian royalty. Handcrafted in Jaipur from BIS 916 hallmarked pure gold, each piece carries centuries of sacred metalworking art.',
      image: 'https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?auto=format&fit=crop&w=1600&q=85',
      badgeText: 'BIS 916 HALLMARKED PURE GOLD',
      curationLabel: '22K & 18K Certified Gold · Hand-Chased in Jaipur'
    },
    shortcuts: [
      {
        id: 'gold-necklaces',
        name: 'Necklaces & Haslis',
        filterType: 'Necklaces',
        image: 'https://images.unsplash.com/photo-1598560917505-59a3ad559071?auto=format&fit=crop&w=600&q=80',
        tagline: 'Temple Collars & Chokers'
      },
      {
        id: 'gold-earrings',
        name: 'Earrings & Jhumkas',
        filterType: 'Earrings',
        image: 'https://images.unsplash.com/photo-1632525232786-376be8c06eea?auto=format&fit=crop&w=600&q=80',
        tagline: 'Fluted Drops & Huggies'
      },
      {
        id: 'gold-bangles',
        name: 'Bangles & Kadas',
        filterType: 'Bangles',
        image: 'https://images.pexels.com/photos/30819131/pexels-photo-30819131.jpeg?auto=compress&cs=tinysrgb&w=600',
        tagline: 'Solid 22K Royal Kadas'
      },
      {
        id: 'gold-bracelets',
        name: 'Gold Bracelets',
        filterType: 'Bracelets',
        image: 'https://images.pexels.com/photos/12194309/pexels-photo-12194309.jpeg?auto=compress&cs=tinysrgb&w=600',
        tagline: 'Articulated Sculpted Links'
      },
      {
        id: 'gold-rings',
        name: 'Gold Rings',
        filterType: 'Rings',
        image: 'https://images.pexels.com/photos/17261921/pexels-photo-17261921.jpeg?auto=compress&cs=tinysrgb&w=600',
        tagline: 'Mirror Polki & Dome Bands'
      },
      {
        id: 'gold-pendants',
        name: 'Gold Pendants',
        filterType: 'Pendants',
        image: 'https://images.unsplash.com/photo-1599643477877-530eb83abc8e?auto=format&fit=crop&w=600&q=80',
        tagline: 'Solar Medallions & Polki Drops'
      }
    ],
    products: [],
    relatedProducts: [],

    editorialSection: {

      title: 'The Eternal Majesty of 22K Gold',
      subtitle: 'Forged in Jaipur · Guaranteed by BIS 916 Hallmark',
      description: 'We source only highest-purity bullion, refined to 916 purity and shaped using ancestral metalworking tools unchanged since the 17th century court ateliers of Amber.',
      quote: 'Gold is not merely a metal in our culture; it is distilled sunlight, passed down across generations.',
      image: 'https://images.unsplash.com/photo-1598560917505-59a3ad559071?auto=format&fit=crop&w=1200&q=85',
      badge: 'BIS 916 ASSURANCE'
    }
  },

  silver: {
    slug: 'silver',
    hero: {
      title: 'Sterling Silver Collection',
      subtitle: '925 Fine Silver Creations, Sculptural Cuffs & Tribal Talismans',
      kicker: 'HAUTE JOAILLERIE · ARCHIVE 2026',
      description: 'Experience the cool, poetic beauty of high-purity silver. Hand-forged by generational silversmiths with anti-tarnish rhodium shielding.',
      image: 'https://images.pexels.com/photos/8688582/pexels-photo-8688582.jpeg?auto=compress&cs=tinysrgb&w=1600',
      badgeText: '925 STERLING SILVER HALLMARK',
      curationLabel: 'Generational Silversmithing · Hypoallergenic & Rhodium-Plated'
    },
    shortcuts: [
      {
        id: 'silver-necklaces',
        name: 'Silver Collars',
        filterType: 'Necklaces',
        image: 'https://images.pexels.com/photos/8688582/pexels-photo-8688582.jpeg?auto=compress&cs=tinysrgb&w=600',
        tagline: 'Gemstone Collars & Snake Chains'
      },
      {
        id: 'silver-earrings',
        name: 'Silver Earrings',
        filterType: 'Earrings',
        image: 'https://images.pexels.com/photos/8687795/pexels-photo-8687795.jpeg?auto=compress&cs=tinysrgb&w=600',
        tagline: 'Lotus Drops & Sculptural Hoops'
      },
      {
        id: 'silver-bangles',
        name: 'Silver Bangles',
        filterType: 'Bangles',
        image: 'https://images.pexels.com/photos/2849743/pexels-photo-2849743.jpeg?auto=compress&cs=tinysrgb&w=600',
        tagline: 'Tribal Kadas & Twisted Bangles'
      },
      {
        id: 'silver-bracelets',
        name: 'Silver Bracelets',
        filterType: 'Bracelets',
        image: 'https://images.pexels.com/photos/31016834/pexels-photo-31016834.jpeg?auto=compress&cs=tinysrgb&w=600',
        tagline: 'Curb Chains & Open Cuffs'
      },
      {
        id: 'silver-rings',
        name: 'Silver Rings',
        filterType: 'Rings',
        image: 'https://images.pexels.com/photos/30377038/pexels-photo-30377038.jpeg?auto=compress&cs=tinysrgb&w=600',
        tagline: 'Fluted Bands & Dome Rings'
      },
      {
        id: 'silver-pendants',
        name: 'Silver Pendants',
        filterType: 'Pendants',
        image: 'https://images.pexels.com/photos/30373001/pexels-photo-30373001.jpeg?auto=compress&cs=tinysrgb&w=600',
        tagline: 'Amethyst & Moonstone Drops'
      }
    ],

    products: [],
    relatedProducts: [],
    editorialSection: {
      title: 'The Moonlit Radiance of 925 Silver',
      subtitle: 'Pure Craft · Anti-Tarnish Rhodium Finish',
      description: 'Silver has held a sacred place in Indian ritual adornment for millennia—revered as the cool metal of the moon. Our sterling collection features protective rhodium sealing.',
      quote: 'If gold is the blaze of the noon sun, silver is the quiet wisdom of desert starlight.',
      image: 'https://images.pexels.com/photos/8688582/pexels-photo-8688582.jpeg?auto=compress&cs=tinysrgb&w=1200',
      badge: 'CHANDI ATELIER'
    }
  },

  diamond: {
    slug: 'diamond',
    hero: {
      title: 'The Diamond Vault',
      subtitle: 'GIA Certified Solitaires, Rare Rose Cuts & Gossamer Platinum Settings',
      kicker: 'HAUTE JOAILLERIE · ARCHIVE 2026',
      description: 'Explore museum-grade diamonds of exceptional fire and scintillation. Each solitaire is hand-selected and set in gossamer platinum or 18K white gold.',
      image: 'https://images.unsplash.com/photo-1603561591411-07134e71a2a9?auto=format&fit=crop&w=1600&q=85',
      badgeText: '100% GIA CERTIFIED NATURAL DIAMONDS',
      curationLabel: 'Triple Excellent Cuts · Conflict-Free & Laser Inscribed'
    },
    shortcuts: [
      {
        id: 'diamond-rings',
        name: 'Solitaire Rings',
        filterType: 'Rings',
        image: 'https://images.unsplash.com/photo-1605100804763-247f67b3557e?auto=format&fit=crop&w=600&q=80',
        tagline: 'Cushion & Emerald Solitaires'
      },
      {
        id: 'diamond-bracelets',
        name: 'Tennis Bracelets',
        filterType: 'Bracelets',
        image: 'https://images.pexels.com/photos/12194326/pexels-photo-12194326.jpeg?auto=compress&cs=tinysrgb&w=600',
        tagline: 'Continuous GIA Solitaire Lines'
      },
      {
        id: 'diamond-earrings',
        name: 'Diamond Studs & Drops',
        filterType: 'Earrings',
        image: 'https://images.unsplash.com/photo-1535632066927-ab7c9ab60908?auto=format&fit=crop&w=600&q=80',
        tagline: 'Ethereal Drops & Solitaire Studs'
      },
      {
        id: 'diamond-necklaces',
        name: 'Diamond Necklaces',
        filterType: 'Necklaces',
        image: 'https://images.pexels.com/photos/20838859/pexels-photo-20838859/free-photo-of-woman-in-diamond-necklace.jpeg?auto=compress&cs=tinysrgb&w=600',
        tagline: 'Rivière & Double-Tier Collars'
      },
      {
        id: 'diamond-pendants',
        name: 'Diamond Pendants',
        filterType: 'Pendants',
        image: 'https://images.pexels.com/photos/12197267/pexels-photo-12197267.jpeg?auto=compress&cs=tinysrgb&w=600',
        tagline: 'Floating Solitaire Medallions'
      }
    ],

    products: [],
    relatedProducts: [],
    editorialSection: {
      title: 'The Eternal Fire of Natural Diamonds',
      subtitle: 'Conflict-Free · GIA Certified · Cut for Maximum Fire',
      description: 'We believe true luxury begins with provenance. Every diamond in the LuxeAura Vault is ethically mined, GIA certified, and laser-inscribed with a unique serial number matching its gemological passport.',
      quote: 'A diamond is forever not merely because it endures, but because it holds light that never fades.',
      image: 'https://images.unsplash.com/photo-1605100804763-247f67b3557e?auto=format&fit=crop&w=1200&q=85',
      badge: 'GIA CERTIFIED VAULT'
    }
  }
};

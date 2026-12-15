import { CategoryPageData } from '../models/jewellery.model';

export const COLLECTIONS_DATA: Record<string, CategoryPageData> = {
  bracelets: {
    slug: 'bracelets',
    hero: {
      title: 'Haute Bracelets & Cuffs',
      subtitle: 'Continuous Tennis Solitaires, Pure 22K Links & Sterling Cuffs',
      kicker: 'HAUTE JOAILLERIE · ARCHIVE 2026',
      description: 'Articulated fluid bands conceived to drape like liquid precious metal upon the wrist.',
      image: 'https://images.pexels.com/photos/12194309/pexels-photo-12194309.jpeg?auto=compress&cs=tinysrgb&w=1600',
      badgeText: 'ARTICULATED FLUID WEAVES',
      curationLabel: 'Hand-Assembled in Platinum, 22K Gold & 925 Silver'
    },
    shortcuts: [
      {
        id: 'tennis',
        name: 'Tennis Bracelets',
        filterType: 'Tennis Bracelets',
        image: 'https://images.pexels.com/photos/12194326/pexels-photo-12194326.jpeg?auto=compress&cs=tinysrgb&w=600',
        tagline: 'Continuous GIA Solitaires'
      },
      {
        id: 'link',
        name: 'Link Bracelets',
        filterType: 'Link Bracelets',
        image: 'https://images.pexels.com/photos/12194309/pexels-photo-12194309.jpeg?auto=compress&cs=tinysrgb&w=600',
        tagline: 'Solid 22K Curb & Byzantine'
      },
      {
        id: 'cuff',
        name: 'Cuff & Chain',
        filterType: 'Chain Bracelets',
        image: 'https://images.pexels.com/photos/31016834/pexels-photo-31016834.jpeg?auto=compress&cs=tinysrgb&w=600',
        tagline: '925 Silver Curb Chains'
      }
    ],
    products: [],
    relatedProducts: [],
    editorialSection: {
      title: 'Fluidity in Precious Metal',
      subtitle: 'Engineered for Movement',
      description: 'A fine bracelet must never feel rigid. Our karigars individually hand-pin every link with hidden dual-pin hinges, ensuring the bracelet drapes around the wrist like velvet.',
      quote: 'True luxury on the wrist is not weight; it is the sensation of continuous, effortless grace.',
      image: 'https://images.pexels.com/photos/12194309/pexels-photo-12194309.jpeg?auto=compress&cs=tinysrgb&w=1200',
      badge: 'CRAFT FOCUS'
    }
  },

  bangles: {
    slug: 'bangles',
    hero: {
      title: 'The Heritage Bangle & Kada Vault',
      subtitle: 'Imperial Jali Filigree, Temple Nakshi & Tribal Silver Torcs',
      kicker: 'HAUTE JOAILLERIE · ARCHIVE 2026',
      description: 'Heirloom wristwear rooted in ceremonial Indian tradition, hand-chased in 22K hallmarked gold and heavy sterling silver.',
      image: 'https://images.pexels.com/photos/30819131/pexels-photo-30819131.jpeg?auto=compress&cs=tinysrgb&w=1600',
      badgeText: 'ROYAL RAJPUTANA KADAS',
      curationLabel: 'Hand-Pierced Openwork & Solid Gold Cores'
    },
    shortcuts: [
      {
        id: 'royal-kadas',
        name: 'Royal Kadas',
        filterType: 'Royal Kadas',
        image: 'https://images.pexels.com/photos/30819131/pexels-photo-30819131.jpeg?auto=compress&cs=tinysrgb&w=600',
        tagline: '22K Filigree & Tribal Torcs'
      },
      {
        id: 'stacking',
        name: 'Stacking Sets',
        filterType: 'Stacking Sets',
        image: 'https://images.pexels.com/photos/30819131/pexels-photo-30819131.jpeg?auto=compress&cs=tinysrgb&w=600',
        tagline: 'Hand-Chased 22K Sets'
      }
    ],
    products: [],
    relatedProducts: [],
    editorialSection: {
      title: 'The Sacred Cadence of Kadas',
      subtitle: 'Centuries of Royal Arm Adornment',
      description: 'The solid kada represents sovereignty and protection in Rajasthani court culture. We preserve the ancient technique of repoussé and jali piercing that has distinguished royal Jaipur jewelers since 1727.',
      quote: 'A kada carries the gravity of ancestral memory; each strike of the karigar chisel honours those who came before.',
      image: 'https://images.pexels.com/photos/30819131/pexels-photo-30819131.jpeg?auto=compress&cs=tinysrgb&w=1200',
      badge: 'HERITAGE ESSAY'
    }
  },

  pendants: {
    slug: 'pendants',
    hero: {
      title: 'Solitaire & Polki Pendants',
      subtitle: 'Suspended Light, Basra Pearls & Floating Certified Diamonds',
      kicker: 'HAUTE JOAILLERIE · ARCHIVE 2026',
      description: 'Intimate amulets and brilliant solitaires designed to rest near the heart on delicate precious chains.',
      image: 'https://images.unsplash.com/photo-1599643477877-530eb83abc8e?auto=format&fit=crop&w=1600&q=85',
      badgeText: 'SOLITAIRES & MODERN POLKI',
      curationLabel: 'GIA Solitaires & South Sea Pearls'
    },
    shortcuts: [
      {
        id: 'solitaires',
        name: 'Solitaire Pendants',
        filterType: 'Solitaire Pendants',
        image: 'https://images.pexels.com/photos/12197267/pexels-photo-12197267.jpeg?auto=compress&cs=tinysrgb&w=600',
        tagline: 'Oval & Horizon Diamonds'
      },
      {
        id: 'polki-pearl',
        name: 'Polki & Pearl',
        filterType: 'Polki & Pearl Pendants',
        image: 'https://images.unsplash.com/photo-1599643477877-530eb83abc8e?auto=format&fit=crop&w=600&q=80',
        tagline: 'Baroque Pearls & Crescent Gold'
      },
      {
        id: 'gemstone-pendants',
        name: 'Gemstone Drops',
        filterType: 'Gemstone Pendants',
        image: 'https://images.pexels.com/photos/30373001/pexels-photo-30373001.jpeg?auto=compress&cs=tinysrgb&w=600',
        tagline: 'Amethyst & Sri Lankan Moonstones'
      }
    ],
    products: [],
    relatedProducts: [],
    editorialSection: {
      title: 'An Intimate Heirloom',
      subtitle: 'Worn Close, Cherished Forever',
      description: 'A pendant is the most intimate of ornaments. Suspended upon whisper-fine Venetian chains, our creations pair certified solitaires with antique Basra pearls.',
      quote: 'Light catches the pendant first; it is the silent spark of every encounter.',
      image: 'https://images.pexels.com/photos/19564918/pexels-photo-19564918.jpeg?auto=compress&cs=tinysrgb&w=1200',
      badge: 'SOLITAIRE VAULT'
    }
  },

  'new-arrivals': {
    slug: 'new-arrivals',
    hero: {
      title: 'The New Edit · Archive 2026',
      subtitle: 'Newly Released Haute Creations Fresh from the Jaipur Atelier',
      kicker: 'HAUTE JOAILLERIE · ARCHIVE 2026',
      description: 'Discover the latest expressions of Indian high craftsmanship. Contemporary geometric silhouettes meet ancestral temple metalworking.',
      image: 'https://images.unsplash.com/photo-1603561591411-07134e71a2a9?auto=format&fit=crop&w=1600&q=85',
      badgeText: 'ARCHIVE 2026 RELEASES',
      curationLabel: 'Curated by Master Gemologist Gayatri Devi'
    },
    shortcuts: [
      {
        id: 'new-bracelets',
        name: 'Bracelets',
        filterType: 'Bracelets',
        image: 'https://images.pexels.com/photos/12194326/pexels-photo-12194326.jpeg?auto=compress&cs=tinysrgb&w=600',
        tagline: 'Tennis & Sculpted Links'
      },
      {
        id: 'new-bangles',
        name: 'Bangles & Kadas',
        filterType: 'Bangles',
        image: 'https://images.pexels.com/photos/29891244/pexels-photo-29891244.jpeg?auto=compress&cs=tinysrgb&w=600',
        tagline: 'Filigree & Tribal Torcs'
      },
      {
        id: 'new-pendants',
        name: 'Pendants',
        filterType: 'Pendants',
        image: 'https://images.pexels.com/photos/12197267/pexels-photo-12197267.jpeg?auto=compress&cs=tinysrgb&w=600',
        tagline: 'Solitaires & Gem Drops'
      }
    ],
    products: [],
    relatedProducts: [],
    editorialSection: {
      title: 'A New Chapter of Rare Artistry',
      subtitle: 'Modernity Rooted in Provenance',
      description: 'Our Archive 2026 designs honor centuries of Rajasthani goldsmithing while paring ornamentation down to bold, sculptural essentials.',
      quote: 'Innovation in jewellery is not about abandoning heritage; it is about clarifying it.',
      image: 'https://images.unsplash.com/photo-1535632066927-ab7c9ab60908?auto=format&fit=crop&w=1200&q=85',
      badge: 'ATELIER NEW VISION'
    }
  },

  'best-sellers': {
    slug: 'best-sellers',
    hero: {
      title: 'Iconic Masterpieces',
      subtitle: 'Our Most Coveted Jewels & Enduring Maison Signatures',
      kicker: 'HAUTE JOAILLERIE · ARCHIVE 2026',
      description: 'Acclaimed creations cherished worldwide for exceptional gemstones, architectural balance, and immaculate craftsmanship.',
      image: 'https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?auto=format&fit=crop&w=1600&q=85',
      badgeText: 'MOST COVETED MAISON ICONS',
      curationLabel: 'Permanent Archival Collection'
    },
    shortcuts: [
      {
        id: 'best-bracelets',
        name: 'Tennis Bracelets',
        filterType: 'Bracelets',
        image: 'https://images.pexels.com/photos/12194326/pexels-photo-12194326.jpeg?auto=compress&cs=tinysrgb&w=600',
        tagline: 'Lumière 5.5 ct Platinum'
      },
      {
        id: 'best-bangles',
        name: 'Royal Kadas',
        filterType: 'Bangles',
        image: 'https://images.pexels.com/photos/30819131/pexels-photo-30819131.jpeg?auto=compress&cs=tinysrgb&w=600',
        tagline: 'Maharani 22K Filigree'
      },
      {
        id: 'best-pendants',
        name: 'Polki Pendants',
        filterType: 'Pendants',
        image: 'https://images.unsplash.com/photo-1599643477877-530eb83abc8e?auto=format&fit=crop&w=600&q=80',
        tagline: 'Mayurakshi Pearl Drop'
      }
    ],
    products: [],
    relatedProducts: [],
    editorialSection: {
      title: 'Enduring Elegance Across Decades',
      subtitle: 'Proven Silhouettes Cherished by Generations',
      description: 'Each iconic jewel in this curation has won the adoration of private salon patrons across New Delhi, Mumbai, and London for its timeless allure.',
      quote: 'Icons are never manufactured; they are recognized by those who recognize true grace.',
      image: 'https://images.unsplash.com/photo-1605100804763-247f67b3557e?auto=format&fit=crop&w=1200&q=85',
      badge: 'PERMANENT ARCHIVE'
    }
  }
};

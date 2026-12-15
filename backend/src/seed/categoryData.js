
const categoryData = [
    {
        name: 'Earrings',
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

        editorialSection: {
            title: 'Artistry in Every Drop',
            subtitle: 'The Heritage of Kundan & Polki',
            description: 'Each earring in our curation is born from months of meticulous setting. Artisans in our Jaipur salon gently wrap raw, uncut stones in foil of 24-karat gold, creating a depth of light unmatched by modern mechanical casting.',
            quote: 'Jewellery is not meant to demand attention; it is meant to hold it quietly.',
            image: 'https://images.pexels.com/photos/1413420/pexels-photo-1413420.jpeg?auto=compress&cs=tinysrgb&w=1200',
            badge: 'SALON NOTE'
        }
    },

    {
        name: 'Necklaces',
        slug: 'necklaces',

        hero: {
            title: 'Neckpieces & Collars',
            subtitle: 'From Temple Geometry to Imperial Kundan Chokers',
            kicker: 'HAUTE JOAILLERIE · ARCHIVE 2026',
            description: 'Archival necklaces hand-beaten in pure 22K gold, strung with natural Basra seed pearls, and finished with delicate reverse enameling.',
            image: 'https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?auto=format&fit=crop&w=1600&q=85',
            badgeText: 'ARCHIVAL SUITES',
            curationLabel: 'Jaipur Master Artisans · 22K Hallmarked'
        },

        shortcuts: [
            {
                id: 'chains',
                name: 'Gold Chains',
                filterType: 'Gold Chains',
                image: 'https://images.pexels.com/photos/248077/pexels-photo-248077.jpeg?auto=compress&cs=tinysrgb&w=600',
                tagline: 'Articulated Rope & Curb Weaves'
            },
            {
                id: 'pendants',
                name: 'Pendant Necklaces',
                filterType: 'Pendant Necklaces',
                image: 'https://images.pexels.com/photos/1191531/pexels-photo-1191531.jpeg?auto=compress&cs=tinysrgb&w=600',
                tagline: 'Polki Medallions & Solitaires'
            },
            {
                id: 'layered',
                name: 'Layered Necklaces',
                filterType: 'Layered Necklaces',
                image: 'https://images.pexels.com/photos/177332/pexels-photo-177332.jpeg?auto=compress&cs=tinysrgb&w=600',
                tagline: 'Cascading Pearl & Gem Malas'
            },
            {
                id: 'statement',
                name: 'Statement Necklaces',
                filterType: 'Statement Necklaces',
                image: 'https://images.pexels.com/photos/2849743/pexels-photo-2849743.jpeg?auto=compress&cs=tinysrgb&w=600',
                tagline: 'Grand Haslis & Kundan Collars'
            }
        ],

        editorialSection: {
            title: 'The Weight of Majesty',
            subtitle: 'Imperial Chokers & Temple Geometry',
            description: 'The necklace has long served as the centerpiece of Indian ceremonial adornment. Our artisans work with unhurried devotion, hand-chasing pure gold torque collars and articulating individual kundan links.',
            quote: 'A royal collar does not simply sit upon the chest; it anchors the silhouette of an empress.',
            image: 'https://images.pexels.com/photos/2849743/pexels-photo-2849743.jpeg?auto=compress&cs=tinysrgb&w=1200',
            badge: 'ARCHIVE ESSAY'
        }
    },

    {
        name: 'Rings',
        slug: 'rings',

        hero: {
            title: 'The Art of Adornment · Rings',
            subtitle: 'Solitaires, Antique Polki & Sculptural Gold Bands',
            kicker: 'HAUTE JOAILLERIE · ARCHIVE 2026',
            description: 'From museum-grade D-flawless cushion solitaires to historic Rajput Aarsi portrait rings set with unbroken diamond slices.',
            image: 'https://images.unsplash.com/photo-1605100804763-247f67b3557e?auto=format&fit=crop&w=1600&q=85',
            badgeText: 'CERTIFIED SOLITAIRES & POLKI',
            curationLabel: 'GIA & IGI Certified · Conflict-Free Natural Diamonds'
        },

        shortcuts: [
            {
                id: 'solitaires',
                name: 'Solitaire Rings',
                filterType: 'Solitaire Rings',
                image: 'https://images.unsplash.com/photo-1605100804763-247f67b3557e?auto=format&fit=crop&w=600&q=80',
                tagline: 'Cushion, Oval & Emerald Cuts'
            },
            {
                id: 'bands',
                name: 'Diamond Bands',
                filterType: 'Diamond Rings',
                image: 'https://images.pexels.com/photos/19525067/pexels-photo-19525067/free-photo-of-engagement-ring-in-a-box.jpeg?auto=compress&cs=tinysrgb&w=600',
                tagline: 'Micro-Pavé & Eternity Weaves'
            },
            {
                id: 'statement',
                name: 'Statement Rings',
                filterType: 'Statement Rings',
                image: 'https://images.pexels.com/photos/17261921/pexels-photo-17261921.jpeg?auto=compress&cs=tinysrgb&w=600',
                tagline: 'Grand Mirror Polki Aarsi'
            },
            {
                id: 'everyday',
                name: 'Everyday Rings',
                filterType: 'Everyday Rings',
                image: 'https://images.pexels.com/photos/94843/pexels-photo-94843.jpeg?auto=compress&cs=tinysrgb&w=600',
                tagline: 'Fluted Bands & Gold Wraps'
            }
        ],

        editorialSection: {
            title: 'Intimacy of the Ring',
            subtitle: 'Where Rare Stones Meet Kinetic Grace',
            description: 'A ring is the only piece of fine jewellery the wearer observes continuously. For this reason, our ateliers engineer ring baskets with eight micro-claws and pavé bridges that capture peripheral ambient light.',
            quote: 'We sculpt rings not to be stored away in iron safes, but to move through life with effortless grace.',
            image: 'https://images.pexels.com/photos/17261921/pexels-photo-17261921.jpeg?auto=compress&cs=tinysrgb&w=1200',
            badge: 'ATELIER INSIGHT'
        }
    }
];

module.exports = categoryData;

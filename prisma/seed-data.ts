/**
 * Seed data. Campus names and locations are real. Hostel and pickup-point lists are a starting
 * sample to be checked and corrected by admins for each campus (DECISIONS D11).
 */

export type SeedCampus = {
  slug: string;
  shortName: string;
  name: string;
  city: string;
  state: string;
  hostels: string[];
  pickupPoints: { name: string; description?: string }[];
};

const genericPickups = [
  { name: "Main Gate", description: "Inside the main gate, by the security post" },
  { name: "Student Union Building (SUB)", description: "Front entrance" },
  { name: "Main Library", description: "By the library steps" },
  { name: "Central Cafeteria", description: "Beside the cafeteria entrance" },
];

export const CAMPUSES: SeedCampus[] = [
  {
    slug: "unilag",
    shortName: "UNILAG",
    name: "University of Lagos",
    city: "Akoka",
    state: "Lagos",
    hostels: ["Moremi Hall", "Jaja Hall", "Eni Njoku Hall", "Mariere Hall", "Makama Hall", "Fagunwa Hall", "Kofo Ademola Hall", "Madam Tinubu Hall", "Honours Hall", "Sodeinde Hall", "El-Kanemi Hall", "Biobaku Hall", "Amina Hall"],
    pickupPoints: [
      { name: "Main Gate", description: "Inside the main gate, by the security post" },
      { name: "Faculty of Engineering", description: "Front of the faculty building" },
      { name: "Senate House", description: "By the car park" },
      { name: "Jaja Junction", description: "Bus stop opposite Jaja Hall" },
      { name: "New Hall Gate" },
    ],
  },
  {
    slug: "ui",
    shortName: "UI",
    name: "University of Ibadan",
    city: "Ibadan",
    state: "Oyo",
    hostels: ["Queen Elizabeth II Hall", "Idia Hall", "Obafemi Awolowo Hall", "Kenneth Mellanby Hall", "Tedder Hall", "Independence Hall", "Nnamdi Azikiwe Hall", "Sultan Bello Hall", "Alexander Brown Hall", "Tafawa Balewa Hall"],
    pickupPoints: [
      { name: "Main Gate" },
      { name: "Student Union Building (SUB)" },
      { name: "Kenneth Dike Library", description: "By the library steps" },
      { name: "Faculty of Arts" },
    ],
  },
  {
    slug: "oau",
    shortName: "OAU",
    name: "Obafemi Awolowo University",
    city: "Ile-Ife",
    state: "Osun",
    hostels: ["Moremi Hall", "Awolowo Hall", "Angola Hall", "Mozambique Hall", "Fajuyi Hall", "ETF Hall", "Akintola Hall", "Alumni Hall"],
    pickupPoints: [{ name: "Main Gate" }, { name: "Student Union Building (SUB)" }, { name: "Hezekiah Oluwasanmi Library" }, { name: "Oduduwa Hall" }],
  },
  {
    slug: "unn",
    shortName: "UNN",
    name: "University of Nigeria, Nsukka",
    city: "Nsukka",
    state: "Enugu",
    hostels: ["Mary Slessor Hall", "Okpara Hall", "Alvan Ikoku Hall", "Eni Njoku Hall", "Balewa Hall", "Bello Hall", "Kwame Nkrumah Hall", "Okeke Hall", "Isa Kaita Hall"],
    pickupPoints: genericPickups,
  },
  {
    slug: "abu",
    shortName: "ABU",
    name: "Ahmadu Bello University",
    city: "Zaria",
    state: "Kaduna",
    hostels: ["Amina Hall", "Suleiman Hall", "Ribadu Hall", "Danfodio Hall", "Akenzua Hall"],
    pickupPoints: genericPickups,
  },
  {
    slug: "uniben",
    shortName: "UNIBEN",
    name: "University of Benin",
    city: "Benin City",
    state: "Edo",
    hostels: ["Hall 1", "Hall 2", "Hall 3", "Hall 4", "Hall 5", "Hall 6"],
    pickupPoints: genericPickups,
  },
  {
    slug: "lasu",
    shortName: "LASU",
    name: "Lagos State University",
    city: "Ojo",
    state: "Lagos",
    hostels: ["Off-campus (Iba)", "Off-campus (Ojo)", "Off-campus (Igando)"],
    pickupPoints: genericPickups,
  },
  {
    slug: "covenant",
    shortName: "Covenant",
    name: "Covenant University",
    city: "Ota",
    state: "Ogun",
    hostels: ["Peter Hall", "John Hall", "Paul Hall", "Joseph Hall", "Daniel Hall", "Esther Hall", "Mary Hall", "Deborah Hall", "Dorcas Hall", "Lydia Hall"],
    pickupPoints: [{ name: "Cafeteria 1" }, { name: "Cafeteria 2" }, { name: "Centre for Learning Resources (Library)" }, { name: "University Chapel" }],
  },
  {
    slug: "buk",
    shortName: "BUK",
    name: "Bayero University Kano",
    city: "Kano",
    state: "Kano",
    hostels: ["New Site Hostel Block A", "New Site Hostel Block B", "Old Site Hostel"],
    pickupPoints: genericPickups,
  },
  { slug: "unilorin", shortName: "UNILORIN", name: "University of Ilorin", city: "Ilorin", state: "Kwara", hostels: ["Hall A", "Hall B", "Off-campus (Tanke)"], pickupPoints: genericPickups },
  { slug: "futa", shortName: "FUTA", name: "Federal University of Technology, Akure", city: "Akure", state: "Ondo", hostels: ["Hall A", "Hall B", "Off-campus (South Gate)"], pickupPoints: genericPickups },
  { slug: "uniport", shortName: "UNIPORT", name: "University of Port Harcourt", city: "Choba, Port Harcourt", state: "Rivers", hostels: ["Hall A", "Hall B", "Off-campus (Choba)"], pickupPoints: genericPickups },
  { slug: "funaab", shortName: "FUNAAB", name: "Federal University of Agriculture, Abeokuta", city: "Abeokuta", state: "Ogun", hostels: ["Hall A", "Hall B", "Off-campus (Camp)"], pickupPoints: genericPickups },
  { slug: "babcock", shortName: "Babcock", name: "Babcock University", city: "Ilishan-Remo", state: "Ogun", hostels: ["Hall A", "Hall B"], pickupPoints: genericPickups },
  { slug: "unijos", shortName: "UNIJOS", name: "University of Jos", city: "Jos", state: "Plateau", hostels: ["Hall A", "Hall B", "Off-campus (Bauchi Road)"], pickupPoints: genericPickups },
];

/** Two delivery zones per campus; hostels alternate between them. Suggested fees in kobo (suppliers set their own). */
export const ZONES = [
  { name: "Inner campus", pickupFeeKobo: 0, deliveryFeeKobo: 15_000 },
  { name: "Outer campus", pickupFeeKobo: 0, deliveryFeeKobo: 25_000 },
];

/** Boost packages suppliers can buy (DECISIONS D22). Starting prices; admins change them. */
export const BOOST_PLANS = [
  { name: "1 day", durationHours: 24, priceKobo: 20_000 },
  { name: "3 days", durationHours: 72, priceKobo: 50_000 },
  { name: "7 days", durationHours: 168, priceKobo: 100_000 },
];

export const CATEGORIES = [
  { slug: "snacks-drinks", name: "Snacks & Drinks", namePcm: "Chop & Drinks" },
  { slug: "provisions", name: "Provisions", namePcm: "Provisions" },
  { slug: "fashion-thrift", name: "Fashion & Thrift", namePcm: "Cloth & Okrika" },
  { slug: "beauty-skincare", name: "Beauty & Skincare", namePcm: "Body & Skin Care" },
  { slug: "phones-gadgets", name: "Phones & Gadgets", namePcm: "Phone & Gadget" },
  { slug: "stationery", name: "Stationery & Books", namePcm: "Book & Biro" },
  { slug: "hostel-essentials", name: "Hostel Essentials", namePcm: "Hostel Things" },
  { slug: "hair", name: "Hair", namePcm: "Hair" },
  { slug: "printing-services", name: "Printing & Services", namePcm: "Printing & Services" },
];

// ───────────── Demo data (skipped in production unless SEED_DEMO_DATA=true) ─────────────

export const DEMO_USERS = {
  admin: { phone: "+2348000000001", name: "Campus Admin" },
  supplierTiti: { phone: "+2348000000002", name: "Titi Adebayo", businessName: "Mama Titi Provisions", slug: "mama-titi-provisions" },
  supplierKemi: { phone: "+2348000000003", name: "Kemi Okafor", businessName: "Thrift by Kemi", slug: "thrift-by-kemi" },
  supplierTunde: { phone: "+2348000000004", name: "Tunde Bello", businessName: "Gadget Plug", slug: "gadget-plug" },
  reseller: { phone: "+2348000000005", name: "Ada Nwosu", storeName: "Ada's Snacks Plug", storeSlug: "ada-snacks" },
  runner: { phone: "+2348000000006", name: "Segun Ajayi" },
} as const;

export type DemoProduct = {
  supplier: "supplierTiti" | "supplierKemi" | "supplierTunde";
  slug: string;
  title: string;
  category: string;
  description: string;
  basePriceKobo: number;
  marginMinKobo: number;
  marginMaxKobo: number | null;
  /** [label, options, stock, priceOverrideKobo?] */
  variants: [string, Record<string, string>, number, number?][];
  colour: string;
  allowPayOnDelivery?: boolean;
};

export const DEMO_PRODUCTS: DemoProduct[] = [
  {
    supplier: "supplierTiti",
    slug: "instant-noodles-carton",
    title: "Instant noodles, chicken flavour (carton of 40)",
    category: "provisions",
    description: "Carton of 40 × 70g packs. Sealed, long expiry date. Perfect for hostel stock-up before exams.",
    basePriceKobo: 1_150_000,
    marginMinKobo: 20_000,
    marginMaxKobo: 200_000,
    variants: [["Default", {}, 25]],
    colour: "#f39b12",
  },
  {
    supplier: "supplierTiti",
    slug: "chocolate-malt-refill",
    title: "Chocolate malt drink refill (500g)",
    category: "provisions",
    description: "500g refill pack. Mix with milk or water for breakfast or late-night reading.",
    basePriceKobo: 420_000,
    marginMinKobo: 10_000,
    marginMaxKobo: 80_000,
    variants: [["Default", {}, 40]],
    colour: "#6b3e1f",
  },
  {
    supplier: "supplierTiti",
    slug: "plantain-chips",
    allowPayOnDelivery: true,
    title: "Plantain chips (pack of 10)",
    category: "snacks-drinks",
    description: "Crunchy plantain chips, 10 small packs. Made fresh in Lagos.",
    basePriceKobo: 250_000,
    marginMinKobo: 5_000,
    marginMaxKobo: 60_000,
    variants: [
      ["Sweet", { flavour: "Sweet" }, 40],
      ["Salted", { flavour: "Salted" }, 30],
    ],
    colour: "#e5b300",
  },
  {
    supplier: "supplierTiti",
    slug: "zobo-6-pack",
    allowPayOnDelivery: true,
    title: "Zobo drink 50cl (pack of 6)",
    category: "snacks-drinks",
    description: "Chilled hibiscus drink with ginger and pineapple. Keep refrigerated.",
    basePriceKobo: 300_000,
    marginMinKobo: 10_000,
    marginMaxKobo: 90_000,
    variants: [["Default", {}, 2]],
    colour: "#8c1c3a",
  },
  {
    supplier: "supplierKemi",
    slug: "thrift-jeans-straight",
    title: "Thrift jeans, straight leg",
    category: "fashion-thrift",
    description: "Grade A thrift denim, washed and ironed. Check the size before ordering.",
    basePriceKobo: 600_000,
    marginMinKobo: 50_000,
    marginMaxKobo: 300_000,
    variants: [
      ["Waist 30", { waist: "30" }, 2],
      ["Waist 32", { waist: "32" }, 3],
      ["Waist 34", { waist: "34" }, 2],
      ["Waist 36", { waist: "36" }, 1, 650_000],
    ],
    colour: "#2f4f7f",
  },
  {
    supplier: "supplierKemi",
    slug: "thrift-hoodie",
    title: "Thrift hoodie",
    category: "fashion-thrift",
    description: "Warm cotton hoodies for harmattan mornings. One of a kind.",
    basePriceKobo: 750_000,
    marginMinKobo: 50_000,
    marginMaxKobo: 350_000,
    variants: [
      ["M · Black", { size: "M", colour: "Black" }, 1],
      ["L · Grey", { size: "L", colour: "Grey" }, 2],
      ["XL · Navy", { size: "XL", colour: "Navy" }, 1],
    ],
    colour: "#3d3d3d",
  },
  {
    supplier: "supplierKemi",
    slug: "shea-butter-250g",
    title: "Unrefined shea butter (250g)",
    category: "beauty-skincare",
    description: "Pure, unrefined shea butter from northern Nigeria. For skin and hair.",
    basePriceKobo: 200_000,
    marginMinKobo: 10_000,
    marginMaxKobo: 100_000,
    variants: [["Default", {}, 30]],
    colour: "#d9c39a",
  },
  {
    supplier: "supplierTunde",
    slug: "power-bank-20000",
    title: "20,000mAh power bank",
    category: "phones-gadgets",
    description: "Charges a phone about 4 times. Two USB ports and USB-C. 6-month seller warranty.",
    basePriceKobo: 1_800_000,
    marginMinKobo: 50_000,
    marginMaxKobo: 400_000,
    variants: [
      ["Black", { colour: "Black" }, 10],
      ["White", { colour: "White" }, 6],
    ],
    colour: "#1d1d1f",
  },
  {
    supplier: "supplierTunde",
    slug: "usb-c-charger-25w",
    title: "USB-C fast charger (25W)",
    category: "phones-gadgets",
    description: "25W wall charger with a 1m USB-C cable.",
    basePriceKobo: 650_000,
    marginMinKobo: 30_000,
    marginMaxKobo: 200_000,
    variants: [["Default", {}, 15]],
    colour: "#4a5568",
  },
  {
    supplier: "supplierTunde",
    slug: "rechargeable-reading-lamp",
    title: "Rechargeable reading lamp",
    category: "hostel-essentials",
    description: "Bright LED desk lamp, up to 8 hours per charge. Lifesaver when there's no light.",
    basePriceKobo: 550_000,
    marginMinKobo: 30_000,
    marginMaxKobo: 200_000,
    variants: [["Default", {}, 12]],
    colour: "#0b8050",
  },
];

/** Products in Ada's demo store: [product slug, margin type, value (kobo or bps), share code]. */
export const DEMO_STORE_ITEMS: [string, "FIXED" | "PERCENT", number, string][] = [
  ["instant-noodles-carton", "FIXED", 50_000, "NDL4KC"],
  ["chocolate-malt-refill", "PERCENT", 1_000, "MALT5H"],
  ["plantain-chips", "FIXED", 30_000, "CHPS2X"],
  ["zobo-6-pack", "PERCENT", 1_500, "ZOBO6P"],
  ["power-bank-20000", "FIXED", 150_000, "PWRBNK"],
];

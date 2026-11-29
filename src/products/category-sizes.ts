export const CATEGORY_SIZES: Readonly<Record<string, readonly string[]>> = {
  camisetas: ['XS', 'S', 'M', 'L', 'XL'],
  hoodies: ['S', 'M', 'L', 'XL'],
  pantalones: ['S', 'M', 'L'],
  chaquetas: ['M', 'L', 'XL'],
  accesorios: ['39', '40', '41', '42', '43'],
};

export const ALL_CATALOG_SIZES: readonly string[] = [
  ...new Set(Object.values(CATEGORY_SIZES).flat()),
];

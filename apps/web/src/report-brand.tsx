import brandImages from "./generated/brand-images.json";

export function ReportBrand() {
  const brand = brandImages.variants.standard;
  return <img className="report-brand mb-3 h-auto w-32" src={brand.fallback}
    alt="Raymond Gray" width={brand.width} height={brand.height} />;
}

export function ReportWebsite() {
  return <p className="mt-2">
    <a href="https://raymond-gray.org" className="font-medium">raymond-gray.org</a>
  </p>;
}

/** A QR code drawn by Rust. An `<img>`, so nothing in the SVG can act; black on white in every theme. */
export function QrImage({ svg, alt }: { svg: string; alt: string }) {
  return (
    <img
      src={`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`}
      alt={alt}
      className="size-44 rounded-md border border-border bg-white"
    />
  );
}

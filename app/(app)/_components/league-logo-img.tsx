// Logo de una liga (la imagen sola). Sirve en el servidor y en el navegador
// (el sidebar lo usa con la dirección que le pasa el layout).
// Si ESPN no dio logo, deja un hueco del mismo tamaño para que todo quede alineado.
export function LeagueLogoImg({ src, name, size = 18 }: { src?: string; name: string; size?: number }) {
  if (!src) return <span aria-hidden className="inline-block shrink-0" style={{ width: size, height: size }} />;
  // <img> normal (no next/image) para no gastar las optimizaciones de imagen del plan gratis de Vercel.
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={name}
      title={name}
      width={size}
      height={size}
      loading="lazy"
      className="inline-block shrink-0 object-contain align-middle"
      style={{ width: size, height: size }}
    />
  );
}

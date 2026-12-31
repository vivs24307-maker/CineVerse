export default function PreviewVideo({ source, title, className = '' }) {
  if (!source) return null;
  return source.direct
    ? <video className={className} src={source.url} autoPlay muted playsInline loop aria-label={title} />
    : <iframe className={className} src={source.url} title={title} allow="autoplay; encrypted-media; picture-in-picture" tabIndex={-1} />;
}

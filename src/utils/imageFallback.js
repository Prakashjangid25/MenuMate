// If the fallback CDN is also unreachable, don't request it repeatedly.
export const imageFallback = src => event => {
  const image = event.currentTarget;
  if (image.src !== src) image.src = src;
};

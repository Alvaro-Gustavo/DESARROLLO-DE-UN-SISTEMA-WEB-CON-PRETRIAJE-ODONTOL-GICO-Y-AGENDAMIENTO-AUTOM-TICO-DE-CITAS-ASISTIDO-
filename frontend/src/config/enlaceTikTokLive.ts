export function enlaceTikTokLive() {
  const alternativa = 'https://www.tiktok.com/live';
  const configurado = process.env.DUODENT_TIKTOK_LIVE_URL;
  if (!configurado) return alternativa;

  try {
    const url = new URL(configurado);
    const esTikTok = url.hostname === 'tiktok.com' || url.hostname === 'www.tiktok.com';
    return esTikTok && url.protocol === 'https:' && !url.username && !url.password
      ? url.href
      : alternativa;
  } catch {
    return alternativa;
  }
}

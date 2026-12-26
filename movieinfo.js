// Movie details for Nook's movie page, from Wikipedia and Wikidata (free, no account, no key).
// Fetched once per movie and then kept with the movie, so opening it again needs no network.
const MovieInfo = (() => {
  const WP = "https://en.wikipedia.org";
  const WD = "https://www.wikidata.org/w/api.php";
  const j = async (url) => { const r = await fetch(url); if (!r.ok) throw new Error(r.status); return r.json(); };
  const commons = (file, w) => `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file)}?width=${w}`;
  const claimIds = (claims, p) => (claims?.[p] || []).map((c) => c.mainsnak?.datavalue?.value?.id).filter(Boolean);
  const claimStr = (claims, p) => claims?.[p]?.[0]?.mainsnak?.datavalue?.value;

  async function findPage(name, year, isShow) {
    const q = `${name} ${year || ""} ${isShow ? "TV series" : "film"}`.replace(/\s+/g, " ").trim();
    const r = await j(`${WP}/w/rest.php/v1/search/page?q=${encodeURIComponent(q)}&limit=6`);
    const pages = r.pages || [];
    const want = isShow ? /series|anime|television|show|manga/i : /film|movie/i;
    const nameN = name.toLowerCase();
    return pages.find((p) => want.test(p.description || "") && p.title.toLowerCase().includes(nameN.split(":")[0]))
      || pages.find((p) => want.test(p.description || "") || /film|series/i.test(p.title))
      || pages[0] || null;
  }

  function plotFrom(text) {
    const m = text.match(/\n==\s*(Plot|Synopsis|Premise|Story|Plot summary|Overview)\s*==\n([\s\S]*?)(\n==[^=]|$)/i);
    if (!m) return "";
    return m[2].replace(/\n===[^=]+===\n/g, "\n").split(/\n+/).map((s) => s.trim()).filter(Boolean).slice(0, 3).join("\n\n");
  }

  async function get(name, year = "", meta = "") {
    const isShow = /season|episode|series/i.test(meta);
    const page = await findPage(name, year, isShow);
    if (!page) return { notFound: true, fetchedAt: Date.now() };
    const title = page.key || page.title.replace(/ /g, "_");
    const [summary, ext] = await Promise.all([
      j(`${WP}/api/rest_v1/page/summary/${encodeURIComponent(title)}`),
      j(`${WP}/w/api.php?action=query&prop=extracts&explaintext=1&redirects=1&format=json&origin=*&titles=${encodeURIComponent(title)}`).catch(() => null),
    ]);
    const text = ext ? Object.values(ext.query?.pages || {})[0]?.extract || "" : "";
    const poster = summary.originalimage?.source || summary.thumbnail?.source || "";
    const posterThumb = summary.thumbnail?.source || poster;

    let cast = [], director = "", runtime = "", genres = [];
    const qid = summary.wikibase_item;
    if (qid) {
      try {
        const ent = (await j(`${WD}?action=wbgetentities&ids=${qid}&props=claims&format=json&origin=*`)).entities[qid];
        const c = ent.claims;
        const castIds = [...new Set([...claimIds(c, "P161"), ...claimIds(c, "P725")])].slice(0, 14);
        const dirIds = claimIds(c, "P57").slice(0, 2);
        const genreIds = claimIds(c, "P136").slice(0, 3);
        const dur = claimStr(c, "P2047");
        if (dur?.amount) runtime = `${Math.round(+dur.amount)} min`;
        const ids = [...castIds, ...dirIds, ...genreIds];
        if (ids.length) {
          const ents = (await j(`${WD}?action=wbgetentities&ids=${ids.join("|")}&props=labels|claims&languages=en&format=json&origin=*`)).entities;
          const label = (id) => ents[id]?.labels?.en?.value || "";
          cast = castIds.map((id) => {
            const img = claimStr(ents[id]?.claims, "P18");
            return { name: label(id), photo: img ? commons(img, 120) : "" };
          }).filter((p) => p.name);
          director = dirIds.map(label).filter(Boolean).join(", ");
          genres = genreIds.map(label).filter(Boolean);
        }
      } catch {}
    }
    return {
      wikiTitle: page.title,
      wikiUrl: summary.content_urls?.desktop?.page || `${WP}/wiki/${title}`,
      description: summary.description || page.description || "",
      poster, posterThumb, cast, director, runtime, genres,
      plot: plotFrom(text) || summary.extract || "",
      intro: summary.extract || "",
      fetchedAt: Date.now(),
    };
  }

  // Extra posters and scenes from TMDB (needs a free personal key; Wikipedia only has one poster).
  async function tmdb(name, year, hint, key) {
    const bearer = key.length > 40;
    const IMG = "https://image.tmdb.org/t/p/";
    const get = async (path) => {
      const url = `https://api.themoviedb.org/3${path}${bearer ? "" : (path.includes("?") ? "&" : "?") + "api_key=" + encodeURIComponent(key)}`;
      const r = await fetch(url, bearer ? { headers: { Authorization: "Bearer " + key } } : {});
      if (r.status === 401) throw new Error("TMDB key not accepted");
      if (!r.ok) throw new Error("TMDB " + r.status);
      return r.json();
    };
    const isShow = /season|episode|series|anime|television/i.test(hint || "");
    const type = isShow ? "tv" : "movie";
    const yearQ = year ? (isShow ? `&first_air_date_year=${year}` : `&year=${year}`) : "";
    let hit = (await get(`/search/${type}?query=${encodeURIComponent(name)}${yearQ}&include_adult=false`)).results?.[0];
    let kind = type;
    if (!hit) {
      hit = (await get(`/search/multi?query=${encodeURIComponent(name)}&include_adult=false`)).results?.find((r) => r.media_type === "movie" || r.media_type === "tv");
      kind = hit?.media_type || type;
    }
    if (!hit) return { posters: [], backdrops: [], at: Date.now() };
    const im = await get(`/${kind}/${hit.id}/images?include_image_language=en,null`);
    const pick = (arr, size, n) => (arr || []).sort((a, b) => (b.vote_count || 0) - (a.vote_count || 0)).slice(0, n).map((p) => IMG + size + p.file_path);
    return {
      id: hit.id, kind,
      posters: pick(im.posters, "w500", 8),
      backdrops: pick(im.backdrops, "w780", 9),
      overview: hit.overview || "",
      at: Date.now(),
    };
  }

  return { get, tmdb };
})();
self.MovieInfo = MovieInfo;

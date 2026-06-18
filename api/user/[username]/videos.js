// /api/user/[username]/videos.js

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'X-API-Key, Authorization, Content-Type');
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    setCorsHeaders(res);
    return res.status(200).end();
  }
  setCorsHeaders(res);

  const authHeader = req.headers['x-api-key'] || req.headers['authorization'];
  if (authHeader !== process.env.API_SECRET_KEY) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const { username, limit = 30, cursor } = req.query;
  if (!username) {
    return res.status(400).json({ error: 'Missing username' });
  }

  try {
    const userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

    if (cursor) {
      // ── Paginated request using internal API ──
      // First we need the secUid – we can fetch the profile quickly just to get it,
      // or store it and pass it along. For simplicity we fetch it inside.
      const profileUrl = `https://www.tiktok.com/@${username}`;
      const profileResp = await fetch(profileUrl, {
        headers: { 'User-Agent': userAgent, 'Accept-Language': 'en-US,en;q=0.9' }
      });
      const profileHtml = await profileResp.text();
      const dataMatch = profileHtml.match(
        /<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application\/json">(.*?)<\/script>/s
      );
      if (!dataMatch) throw new Error('Could not find profile data');
      const profileData = JSON.parse(dataMatch[1]);
      const userDetail = profileData['__DEFAULT_SCOPE__']?.['webapp.user-detail'];
      if (!userDetail) throw new Error('User detail missing');
      const secUid = userDetail.userInfo?.user?.secUid;
      if (!secUid) throw new Error('secUid not found');

      const count = Math.min(parseInt(limit), 35);
      const apiUrl = `https://www.tiktok.com/api/post/item_list/?secUid=${encodeURIComponent(secUid)}&cursor=${cursor}&count=${count}&sourceType=8&appId=1233&region=US&priority_region=US&language=en`;
      const apiResp = await fetch(apiUrl, {
        headers: {
          'User-Agent': userAgent,
          'Accept': 'application/json, text/plain, */*',
          'Referer': `https://www.tiktok.com/@${username}`,
          // Optional: real browser cookies – you can pass them as environment variables if needed
          // 'Cookie': `tt_webid_v2=${process.env.TT_WEBID}; verifyFp=${process.env.VERIFY_FP}`
        }
      });
      const apiData = await apiResp.json();
      if (!apiData.itemList) {
        throw new Error(apiData.message || 'Internal API returned no itemList');
      }
      const items = apiData.itemList;
      const formatted = items.map(v => ({
        id: v.id,
        videoUrl: v.video?.playAddr || v.video?.downloadAddr,
        cover: v.video?.cover || v.video?.dynamicCover,
        width: v.video?.width,
        height: v.video?.height,
        duration: v.video?.duration,
        playCount: v.stats?.playCount,
        diggCount: v.stats?.diggCount,
        commentCount: v.stats?.commentCount,
        shareCount: v.stats?.shareCount,
        downloadCount: v.stats?.downloadCount,
        description: v.desc,
        createTime: v.createTime,
        hashtags: v.textExtra?.filter(t => t.hashtagName).map(t => t.hashtagName) || []
      }));

      return res.status(200).json({
        success: true,
        username,
        secUid,
        videos: formatted,
        count: formatted.length,
        nextCursor: apiData.cursor || apiData.nextCursor || null,
        hasMore: apiData.hasMore ?? (!!apiData.cursor),
        timestamp: new Date().toISOString()
      });
    }

    // ── Initial request (no cursor) – scrape profile HTML (existing logic) ──
    const url = `https://www.tiktok.com/@${username}`;
    const response = await fetch(url, {
      headers: {
        'User-Agent': userAgent,
        'Accept-Language': 'en-US,en;q=0.9'
      }
    });
    const html = await response.text();
    const match = html.match(/<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application\/json">(.*?)<\/script>/s);
    if (!match) throw new Error('Profile data not found');
    const data = JSON.parse(match[1]);
    const userDetail = data['__DEFAULT_SCOPE__']?.['webapp.user-detail'];
    if (!userDetail) throw new Error('User detail missing');

    const userInfo = userDetail.userInfo;
    const secUid = userInfo?.user?.secUid;
    let items = userDetail?.itemList || userDetail?.postList || [];
    const maxLimit = Math.min(parseInt(limit), 50);
    items = items.slice(0, maxLimit);

    const formatted = items.map(v => ({
      id: v.id,
      videoUrl: v.video?.playAddr || v.video?.downloadAddr,
      cover: v.video?.cover || v.video?.dynamicCover,
      width: v.video?.width,
      height: v.video?.height,
      duration: v.video?.duration,
      playCount: v.stats?.playCount,
      diggCount: v.stats?.diggCount,
      commentCount: v.stats?.commentCount,
      shareCount: v.stats?.shareCount,
      downloadCount: v.stats?.downloadCount,
      description: v.desc,
      createTime: v.createTime,
      hashtags: v.textExtra?.filter(t => t.hashtagName).map(t => t.hashtagName) || []
    }));

    // The initial page does not provide a cursor for the next page.
    // You can signal the client to use the internal API with a cursor of 0.
    return res.status(200).json({
      success: true,
      username,
      secUid,
      videos: formatted,
      count: formatted.length,
      nextCursor: formatted.length > 0 ? 0 : null,  // hint: start pagination from cursor=0
      hasMore: formatted.length >= maxLimit,        // assume more if we got the full limit
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    console.error('Videos API error:', err);
    res.status(500).json({ error: err.message || 'Failed to fetch videos' });
  }
}

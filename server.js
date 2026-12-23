import express from "express";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

dotenv.config();
const app = express();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;

app.use(express.static(__dirname));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "jcc_booth_dashboard.html"));
});

const pcoAuth =
  "Basic " +
  Buffer.from(`${process.env.PCO_APP_ID}:${process.env.PCO_SECRET}`).toString("base64");

async function pcoGet(endpoint) {
  const res = await fetch(`https://api.planningcenteronline.com/services/v2${endpoint}`, {
    headers: { Authorization: pcoAuth },
  });
  if (!res.ok) throw new Error(`PCO error: ${res.status}`);
  return res.json();
}

// 1. Get all service types and their upcoming plans (no hardcoded service type ID needed)
app.get("/api/pco/plans", async (req, res) => {
  try {
    const types = await pcoGet(`/service_types`);
    const allPlans = [];

    for (const st of types.data || []) {
      const plansRes = await pcoGet(
        `/service_types/${st.id}/plans?filter=future&order=sort_date&per_page=8`
      );
      for (const p of plansRes.data || []) {
        allPlans.push({
          ...p,
          service_type_id: st.id,
          service_type_name: st.attributes?.name || "Service",
        });
      }
    }

    allPlans.sort(
      (a, b) => new Date(a.attributes.sort_date) - new Date(b.attributes.sort_date)
    );

    res.json({ data: allPlans });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 2. Get Order of Service + Team Members for a specific plan
app.get("/api/pco/plans/:serviceTypeId/:planId", async (req, res) => {
  try {
    const { serviceTypeId, planId } = req.params;
    const [items, team] = await Promise.all([
      pcoGet(`/service_types/${serviceTypeId}/plans/${planId}/items?per_page=100`),
      pcoGet(`/service_types/${serviceTypeId}/plans/${planId}/team_members?per_page=100`),
    ]);
    res.json({ items: items.data, team: team.data });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 3. Get YouTube Live Status
app.get("/api/youtube/status", async (req, res) => {
  try {
    const key = process.env.YOUTUBE_API_KEY;
    const channelId = process.env.YOUTUBE_CHANNEL_ID;
    const searchRes = await fetch(
      `https://www.googleapis.com/youtube/v3/search?part=snippet&channelId=${channelId}&eventType=live&type=video&key=${key}`
    );
    const searchData = await searchRes.json();

    if (!searchData.items || searchData.items.length === 0) {
      return res.json({ status: "OFFLINE", viewers: 0, title: null, url: null });
    }

    const liveVideo = searchData.items[0];
    const videoId = liveVideo.id.videoId;

    const statsRes = await fetch(
      `https://www.googleapis.com/youtube/v3/videos?part=liveStreamingDetails&id=${videoId}&key=${key}`
    );
    const statsData = await statsRes.json();
    const viewers =
      statsData.items?.[0]?.liveStreamingDetails?.concurrentViewers || 0;

    res.json({
      status: "LIVE",
      viewers: Number(viewers),
      title: liveVideo.snippet.title,
      url: `https://www.youtube.com/watch?v=${videoId}`,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`JCC Booth Dashboard running on port ${PORT}`);
});
app.listen(PORT, () => {
  console.log(`JCC Booth Dashboard running at http://localhost:${PORT}/jcc_booth_dashboard.html`);
});

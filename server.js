import express from "express";
import dotenv from "dotenv";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";

dotenv.config();
const app = express();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const STATE_FILE = path.join(__dirname, "data.json");

app.use(express.json());
app.use(express.static(__dirname));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "jcc_booth_dashboard.html"));
});

const DEFAULT_CHANNELS = [
  "Ch 1-6 - Drums",
  "Ch 7-8 - Keys (L/R)",
  "Ch 9 - Acoustic 1",
  "Ch 10 - Electric 1",
  "Ch 11 - Bass",
  "Ch 12 - Acoustic 2",
  "Ch 13 - VOX 1",
  "Ch 14 - VOX 2",
  "Ch 15 - VOX 3",
  "Ch 16 - Lead Vocal",
  "Ch 17-24 - Playback Engineer",
  "Ch 25 - Wireless 1",
  "Ch 26 - Wireless 2",
  "Ch 29 - Beltpack 1",
  "Ch 30 - Beltpack 2",
  "Ch 31 - Wireless BKUP",
  "Ch 32 - Wireless BKUP",
  "Aux 1-2 - Audio Mac",
  "Aux 3-4 - Slides Mac"
];

function readState() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      return JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
    }
  } catch (e) {}
  return { channels: DEFAULT_CHANNELS, patches: {} };
}

function writeState(state) {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

app.get("/api/state", (req, res) => {
  res.json(readState());
});

app.post("/api/state/channels", (req, res) => {
  const state = readState();
  if (Array.isArray(req.body.channels) && req.body.channels.length) {
    state.channels = req.body.channels;
    writeState(state);
  }
  res.json(state);
});

app.post("/api/state/patch/:planId", (req, res) => {
  const state = readState();
  const { planId } = req.params;
  if (req.body.map && typeof req.body.map === "object") {
    state.patches[planId] = req.body.map;
    writeState(state);
  }
  res.json({ planId, map: state.patches[planId] || {} });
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

app.get("/api/pco/live/:serviceTypeId/:planId", async (req, res) => {
  try {
    const { serviceTypeId, planId } = req.params;
    const live = await pcoGet(
      `/service_types/${serviceTypeId}/plans/${planId}/live?include=current_item_time,items`
    );
    const currentItemTime = (live.included || []).find(
      (i) => i.type === "ItemTime" && i.id === live.data?.relationships?.current_item_time?.data?.id
    );
    const currentItem = currentItemTime
      ? (live.included || []).find(
          (i) => i.type === "Item" && i.id === currentItemTime.relationships?.item?.data?.id
        )
      : null;

    res.json({
      active: Boolean(currentItemTime),
      live_at: currentItemTime?.attributes?.live_start_at || null,
      live_end_at: currentItemTime?.attributes?.live_end_at || null,
      item_title: currentItem?.attributes?.title || null,
      item_length: currentItem?.attributes?.length || null,
      server_time: new Date().toISOString(),
    });
  } catch (err) {
    res.json({ active: false, server_time: new Date().toISOString() });
  }
});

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
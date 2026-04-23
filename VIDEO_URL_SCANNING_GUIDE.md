# Video URL Scanning - How It Works

## ✅ What You CAN Scan

### Direct Video File URLs
These are URLs that point directly to downloadable video files:

**Supported formats:**
- `.mp4` - `https://example.com/video.mp4`
- `.webm` - `https://example.com/video.webm`
- `.mov` - `https://example.com/video.mov`
- `.mkv` - `https://example.com/video.mkv`
- `.avi` - `https://example.com/video.avi`

**Examples of VALID video URLs:**
```
✅ https://sample-videos.com/video123/mp4/720/big_buck_bunny_720p_1mb.mp4
✅ https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4
✅ https://www.w3schools.com/html/mov_bbb.mp4
✅ https://file-examples.com/storage/fe1f5f6f8a66f0c0e2e9b5c/2017/04/file_example_MP4_480_1_5MG.mp4
```

**How to use:**
1. Copy the direct video URL
2. Paste it into the extension's URL input field
3. Click "🎥 Scan"
4. The extension will:
   - Download the video from the URL
   - Send it to `/detect/video` endpoint
   - Analyze the video frames
   - Show you the results

## ❌ What You CANNOT Scan

### Streaming Platform URLs
These are URLs from video streaming websites that don't serve raw video files:

**Blocked platforms:**
- YouTube (`youtube.com`, `youtu.be`)
- Vimeo (`vimeo.com`)
- TikTok (`tiktok.com`)
- Instagram (`instagram.com`)
- Twitter/X (`twitter.com`, `x.com`)
- Facebook Watch (`fb.watch`)

**Examples of BLOCKED URLs:**
```
❌ https://www.youtube.com/watch?v=xljhhqweR6I
❌ https://youtu.be/xljhhqweR6I
❌ https://vimeo.com/123456789
❌ https://www.tiktok.com/@user/video/123456789
❌ https://www.instagram.com/p/ABC123/
```

**Why they're blocked:**
- These URLs return HTML pages, not raw video files
- The video content is protected by DRM or requires authentication
- The actual video stream uses proprietary protocols (HLS, DASH, etc.)
- Attempting to fetch them would result in errors

## 🔄 Workaround for Streaming URLs

If you want to scan a video from YouTube, Vimeo, etc.:

### Option 1: Download and Upload
1. Download the video using a tool like:
   - **yt-dlp** (recommended): `yt-dlp https://www.youtube.com/watch?v=VIDEO_ID`
   - **youtube-dl**: `youtube-dl https://www.youtube.com/watch?v=VIDEO_ID`
   - Browser extensions like "Video DownloadHelper"
   
2. Once downloaded, use the **Upload** button (📥) in the extension
3. Select the downloaded video file
4. The extension will analyze it

### Option 2: Use Direct Video Links
Some platforms provide direct video links:
- Right-click on a video player → "Copy video address"
- If it ends in `.mp4`, `.webm`, etc., you can use it directly

## 🧪 Testing Direct Video URLs

Here are some free test video URLs you can use:

### Sample Videos (Public Domain)
```
Big Buck Bunny (720p, 1MB):
https://sample-videos.com/video123/mp4/720/big_buck_bunny_720p_1mb.mp4

Big Buck Bunny (480p, 1.5MB):
https://file-examples.com/storage/fe1f5f6f8a66f0c0e2e9b5c/2017/04/file_example_MP4_480_1_5MG.mp4

Sintel Trailer:
https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4

Elephant Dream:
https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ElephantsDream.mp4
```

## 🔍 How the System Detects Video URLs

### Frontend Logic (JavaScript)
```javascript
// Direct video file patterns
const directVideoPatterns = [
    /\.mp4(\?|$)/i,
    /\.webm(\?|$)/i,
    /\.mov(\?|$)/i,
    /\.mkv(\?|$)/i,
    /\.avi(\?|$)/i
];

// Streaming platform patterns
const streamingPatterns = [
    /youtube\.com/i,
    /youtu\.be/i,
    /vimeo\.com/i,
    /fb\.watch/i,
    /tiktok\.com/i,
    /instagram\.com/i,
    /twitter\.com/i,
    /x\.com/i
];

// Check if URL is a direct video file
const isDirectVideo = directVideoPatterns.some(p => p.test(url));

// Check if URL is from a streaming platform
const isStreamingUrl = streamingPatterns.some(p => p.test(url));

// Only allow direct video files
if (isStreamingUrl) {
    showError("Streaming URLs can't be scanned directly...");
    return;
}

// Send to /detect/video if it's a direct video file
const endpoint = isDirectVideo ? "/detect/video" : "/detect/image";
```

### Backend Logic (Python)
```python
async def _fetch_url(url: str) -> bytes:
    # Block streaming platforms
    streaming_domains = (
        "youtube.com", "youtu.be", "vimeo.com", 
        "fb.watch", "tiktok.com", "instagram.com", 
        "twitter.com", "x.com"
    )
    
    if any(domain in url for domain in streaming_domains):
        raise HTTPException(400, "Streaming platform URLs cannot be fetched")
    
    # Fetch direct video URLs normally
    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.get(url)
        return resp.content
```

## 📊 Video Analysis Process

When you scan a direct video URL:

1. **Frontend** detects it's a video URL (ends in `.mp4`, etc.)
2. **Frontend** sends URL to `/detect/video` endpoint
3. **Backend** downloads the video from the URL
4. **Backend** extracts 16 evenly-spaced frames
5. **Backend** runs deepfake detection on each frame
6. **Backend** performs temporal analysis:
   - Blink pattern analysis
   - Facial landmark consistency
   - Skin texture analysis
   - Optical flow analysis
7. **Backend** aggregates results and returns verdict
8. **Frontend** displays the results with confidence scores

## 🚀 Quick Start

### Scan a Direct Video URL
1. Open the extension sidebar
2. Paste this test URL:
   ```
   https://sample-videos.com/video123/mp4/720/big_buck_bunny_720p_1mb.mp4
   ```
3. Click "🎥 Scan"
4. Wait for analysis (may take 10-30 seconds depending on video length)
5. View results

### Scan a YouTube Video
1. Copy the YouTube URL
2. Download it:
   ```bash
   yt-dlp https://www.youtube.com/watch?v=VIDEO_ID
   ```
3. Open the extension sidebar
4. Click the upload button (📥)
5. Select the downloaded video file
6. Wait for analysis
7. View results

## ⚙️ Configuration

### Maximum Video Size
- Default: 100MB
- Location: `pipeline_one/backend/core/config.py`
- Setting: `MAX_VIDEO_BYTES`

### Frame Sampling
- Default: 16 frames
- Location: `pipeline_one/backend/core/config.py`
- Setting: `VIDEO_FRAME_SAMPLE`

### Timeout
- URL fetch timeout: 30 seconds
- Video processing: No timeout (depends on video length)

## 🐛 Troubleshooting

### "Streaming URLs can't be scanned directly"
- **Cause**: You're trying to scan a YouTube/Vimeo/etc. URL
- **Solution**: Download the video first, then upload it

### "Failed to fetch video URL"
- **Cause**: The URL is not accessible or requires authentication
- **Solution**: Make sure the URL is publicly accessible

### "Remote video too large"
- **Cause**: Video exceeds 100MB limit
- **Solution**: Download and compress the video, then upload

### "Could not extract frames from video"
- **Cause**: Video format is not supported or file is corrupted
- **Solution**: Convert to MP4 format using ffmpeg:
  ```bash
  ffmpeg -i input.mov -c:v libx264 -c:a aac output.mp4
  ```

## 📝 Summary

✅ **Direct video file URLs** (`.mp4`, `.webm`, etc.) → **WORKS**
❌ **Streaming platform URLs** (YouTube, Vimeo, etc.) → **BLOCKED**
🔄 **Workaround**: Download first, then upload

The system is designed this way because streaming platforms don't serve raw video files via simple HTTP GET requests. They use complex streaming protocols that require special handling.

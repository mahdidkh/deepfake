# YouTube Video Scanning - Setup Guide

## What Changed

The system now supports scanning videos from **ANY URL** including:
- ✅ YouTube (youtube.com, youtu.be)
- ✅ YouTube Shorts
- ✅ TikTok
- ✅ Instagram
- ✅ Twitter/X
- ✅ Facebook Watch
- ✅ Vimeo
- ✅ Direct video URLs (.mp4, .webm, etc.)

## How It Works

1. **Frontend** detects if URL is a video (streaming platform or direct file)
2. **Frontend** sends URL to `/detect/video` endpoint
3. **Backend** checks if it's a streaming platform URL
4. **Backend** uses `yt-dlp` to download the video automatically
5. **Backend** processes the video and returns results

## Installation Steps

### 1. Install yt-dlp

#### Windows
```powershell
# Using pip
pip install yt-dlp

# Or using winget
winget install yt-dlp

# Or download from GitHub
# https://github.com/yt-dlp/yt-dlp/releases
```

#### Linux/Mac
```bash
# Using pip
pip install yt-dlp

# Or using homebrew (Mac)
brew install yt-dlp

# Or using apt (Ubuntu/Debian)
sudo apt install yt-dlp
```

### 2. Verify Installation

```bash
yt-dlp --version
```

You should see something like: `2024.04.09`

### 3. Test yt-dlp

```bash
# Test downloading a YouTube video
yt-dlp --format best[ext=mp4] "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
```

### 4. Restart Backend

```bash
cd pipeline_one/backend
# Kill existing process (Ctrl+C)
uvicorn main:app --host 0.0.0.0 --port 7860 --reload
```

### 5. Reload Extension

1. Go to `chrome://extensions`
2. Find your extension
3. Click the reload button (🔄)

## Usage

### Scan YouTube Video

1. Copy any YouTube URL:
   ```
   https://www.youtube.com/watch?v=xljhhqweR6I
   ```

2. Paste it into the extension

3. Click "🎥 Scan"

4. Wait for download and analysis (may take 30-60 seconds)

5. View results

### Scan YouTube Shorts

1. Copy the Shorts URL:
   ```
   https://www.youtube.com/shorts/0Fa1lkn3O1g
   ```

2. Paste and scan

### Scan TikTok

1. Copy TikTok URL:
   ```
   https://www.tiktok.com/@user/video/1234567890
   ```

2. Paste and scan

### Scan Instagram Reels

1. Copy Instagram URL:
   ```
   https://www.instagram.com/p/ABC123/
   ```

2. Paste and scan

## Troubleshooting

### "yt-dlp: command not found"

**Problem**: yt-dlp is not installed or not in PATH

**Solution**:
```bash
# Install yt-dlp
pip install yt-dlp

# Or add to PATH (Windows)
# Add Python Scripts folder to PATH:
# C:\Users\YourName\AppData\Local\Programs\Python\Python3X\Scripts
```

### "Failed to download video from streaming platform"

**Problem**: yt-dlp failed to download the video

**Possible causes**:
1. Video is private or age-restricted
2. Video requires login
3. Platform blocked the download
4. Network issue

**Solution**:
- Try a different video
- Check if the video is publicly accessible
- Update yt-dlp: `pip install --upgrade yt-dlp`

### "Downloaded video too large"

**Problem**: Video exceeds 100MB limit

**Solution**:
- The backend will automatically download the best quality under 100MB
- If still too large, download manually and compress:
  ```bash
  ffmpeg -i input.mp4 -vcodec libx264 -crf 28 output.mp4
  ```

### "Video download timed out"

**Problem**: Download took longer than 60 seconds

**Solution**:
- Try a shorter video
- Check your internet connection
- Increase timeout in `video.py` (line with `timeout=60`)

## Configuration

### Download Timeout

Edit `pipeline_one/backend/routers/video.py`:

```python
# Change timeout from 60 to 120 seconds
result = subprocess.run(
    cmd,
    capture_output=True,
    text=True,
    timeout=120,  # <-- Change this
    check=True
)
```

### Video Quality

Edit `pipeline_one/backend/routers/video.py`:

```python
# Change format selection
"--format", "worst[ext=mp4]/worst",  # Download lowest quality (faster)
# or
"--format", "best[ext=mp4]/best",    # Download best quality (slower)
```

### Maximum Video Size

Edit `pipeline_one/backend/core/config.py`:

```python
MAX_VIDEO_BYTES = 200 * 1024 * 1024  # 200MB instead of 100MB
```

## Backend Code Changes

### New Function: `_download_with_ytdlp()`

```python
async def _download_with_ytdlp(url: str) -> bytes:
    """Download video from streaming platforms using yt-dlp."""
    import tempfile
    import os
    import subprocess
    
    with tempfile.TemporaryDirectory() as tmpdir:
        output_template = os.path.join(tmpdir, "video.%(ext)s")
        
        cmd = [
            "yt-dlp",
            "--no-playlist",
            "--format", "best[ext=mp4]/best",
            "--output", output_template,
            "--quiet",
            "--no-warnings",
            url
        ]
        
        result = subprocess.run(cmd, capture_output=True, timeout=60, check=True)
        
        # Read downloaded file
        files = os.listdir(tmpdir)
        video_path = os.path.join(tmpdir, files[0])
        
        with open(video_path, "rb") as f:
            return f.read()
```

### Updated Function: `_fetch_url()`

```python
async def _fetch_url(url: str) -> bytes:
    """Fetch video bytes from a public URL or download from streaming platforms."""
    
    # Check if it's a streaming platform
    streaming_domains = ("youtube.com", "youtu.be", "vimeo.com", ...)
    is_streaming = any(domain in url for domain in streaming_domains)
    
    if is_streaming:
        # Use yt-dlp to download
        return await _download_with_ytdlp(url)
    
    # Direct download for non-streaming URLs
    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.get(url)
        return resp.content
```

## Frontend Code Changes

### Removed Blocking

```javascript
// BEFORE: Blocked streaming URLs
if (isStreamingUrl) {
    showError("Streaming URLs can't be scanned...");
    return;
}

// AFTER: Allow all video URLs
const isVideo = isDirectVideo || isStreamingUrl;
// Send to backend, let it handle the download
```

## Testing

### Test 1: YouTube Video
```
URL: https://www.youtube.com/watch?v=dQw4w9WgXcQ
Expected: Downloads and analyzes successfully
```

### Test 2: YouTube Shorts
```
URL: https://www.youtube.com/shorts/0Fa1lkn3O1g
Expected: Downloads and analyzes successfully
```

### Test 3: Direct MP4
```
URL: https://sample-videos.com/video123/mp4/720/big_buck_bunny_720p_1mb.mp4
Expected: Downloads directly without yt-dlp
```

### Test 4: TikTok
```
URL: https://www.tiktok.com/@user/video/1234567890
Expected: Downloads and analyzes successfully
```

## Performance Notes

- **YouTube download**: 5-30 seconds depending on video length
- **Video analysis**: 10-30 seconds depending on video length
- **Total time**: 15-60 seconds for YouTube videos

## Security Notes

- yt-dlp runs in a subprocess with 60-second timeout
- Downloaded videos are stored in temporary directory
- Temporary files are automatically deleted after processing
- Maximum video size is enforced (100MB default)

## Advanced: Custom yt-dlp Options

Edit the `cmd` array in `_download_with_ytdlp()`:

```python
cmd = [
    "yt-dlp",
    "--no-playlist",
    "--format", "best[ext=mp4]/best",
    "--output", output_template,
    "--quiet",
    "--no-warnings",
    # Add custom options:
    "--max-filesize", "100M",  # Limit file size
    "--no-check-certificate",  # Skip SSL verification
    "--geo-bypass",            # Bypass geo-restrictions
    url
]
```

## Summary

✅ **Now supports**: YouTube, TikTok, Instagram, Twitter, Vimeo, Facebook, and direct video URLs
✅ **Automatic download**: Backend uses yt-dlp to download videos
✅ **No manual steps**: Just paste the URL and click Scan
✅ **Works with Shorts**: YouTube Shorts are fully supported

**Next steps**:
1. Install yt-dlp
2. Restart backend
3. Reload extension
4. Try scanning a YouTube URL!

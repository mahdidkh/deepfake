# YouTube URL Streaming Fix - Complete Solution

## Problem
When users paste YouTube URLs (e.g., `https://www.youtube.com/watch?v=xljhhqweR6I`) into the extension, the system was:
1. Sending the URL to `/detect/image` endpoint
2. Backend fetching the YouTube page (getting HTML instead of video)
3. Trying to decode HTML as an image → 422 error: "Cannot decode image bytes"

## Root Causes Found

### 1. **sidebar.js** (Fixed ✅)
- Had streaming URL detection but extension wasn't reloaded
- Location: `extension/src/sidebar/sidebar.js` line 123

### 2. **sidebar-injector.js** (Fixed ✅)
- **CRITICAL**: This file had a duplicate `doScan()` function WITHOUT streaming URL protection
- This was the main culprit — it's the actual code running in the shadow DOM sidebar
- Location: `extension/src/sidebar/sidebar-injector.js` line 716

### 3. **content.js** (Fixed ✅)
- Auto-scans video elements on YouTube pages
- Was sending YouTube video element URLs to the API
- Location: `extension/src/content/content.js` line 27

### 4. **Backend image router** (Fixed ✅)
- Had no guard against streaming URLs
- Would attempt to fetch and decode them
- Location: `pipeline_one/backend/routers/image.py` line 204

### 5. **Backend video router** (Already Fixed ✅)
- Already had streaming URL protection
- Location: `pipeline_one/backend/routers/video.py` line 182

## All Changes Made

### Frontend Changes

#### 1. `extension/src/sidebar/sidebar.js`
```javascript
// Added streaming URL detection and early return
const streamingPatterns = [/youtube\.com/i, /youtu\.be/i, /vimeo\.com/i, ...];
if (isStreamingUrl) {
    showError("Streaming URLs (YouTube, Vimeo, etc.) can't be scanned directly...");
    return;
}
```

#### 2. `extension/src/sidebar/sidebar-injector.js` ⚠️ CRITICAL FIX
```javascript
// Added same streaming URL protection to doScan() function
const directVideoPatterns = [/\.mp4(\?|$)/i, /\.webm(\?|$)/i, ...];
const streamingPatterns = [/youtube\.com/i, /youtu\.be/i, ...];
if (isStreamingUrl) {
    showError("Streaming URLs (YouTube, Vimeo, etc.) can't be scanned directly...");
    return;
}
```

#### 3. `extension/src/content/content.js`
```javascript
// Added streaming domain list
const STREAMING_DOMAINS = ["youtube.com", "youtu.be", "vimeo.com", ...];

// Skip video elements on streaming platforms
if (el.tagName === "VIDEO" && STREAMING_DOMAINS.some(d => window.location.hostname.includes(d))) 
    return false;
```

### Backend Changes

#### 4. `pipeline_one/backend/routers/image.py`
```python
async def _fetch_url(url: str) -> bytes:
    # Added streaming platform check
    streaming_domains = ("youtube.com", "youtu.be", "vimeo.com", ...)
    if any(domain in url for domain in streaming_domains):
        raise HTTPException(400, "Streaming platform URLs cannot be fetched directly...")
```

#### 5. `pipeline_one/backend/routers/video.py`
Already had protection (no changes needed)

## How to Test

### 1. Reload Extension
```
1. Go to chrome://extensions
2. Find your extension
3. Click the reload button (circular arrow icon)
4. Verify the extension reloaded successfully
```

### 2. Restart Backend
```bash
cd pipeline_one/backend
# Kill existing process (Ctrl+C)
uvicorn main:app --host 0.0.0.0 --port 7860 --reload
```

### 3. Test Cases

#### Test 1: YouTube URL in Sidebar
1. Open extension sidebar
2. Paste: `https://www.youtube.com/watch?v=xljhhqweR6I`
3. Click "Scan"
4. **Expected**: Error message "Streaming URLs (YouTube, Vimeo, etc.) can't be scanned directly..."

#### Test 2: Direct Video URL
1. Paste a direct .mp4 URL (e.g., `https://example.com/video.mp4`)
2. Click "Scan"
3. **Expected**: Request goes to `/detect/video` endpoint

#### Test 3: Image URL
1. Paste an image URL (e.g., `https://example.com/image.jpg`)
2. Click "Scan"
3. **Expected**: Request goes to `/detect/image` endpoint

#### Test 4: YouTube Page Auto-Scan
1. Navigate to YouTube.com
2. **Expected**: No auto-scan badges appear on video players

## Supported Streaming Platforms (Blocked)
- YouTube (youtube.com, youtu.be)
- Vimeo (vimeo.com)
- TikTok (tiktok.com)
- Instagram (instagram.com)
- Twitter/X (twitter.com, x.com)
- Facebook Watch (fb.watch)

## Supported Direct Video URLs (Allowed)
- .mp4 files
- .webm files
- .mov files
- .mkv files

## User Workflow for YouTube Videos
1. User wants to scan a YouTube video
2. Extension shows error: "Streaming URLs can't be scanned directly"
3. User downloads the video using yt-dlp or similar tool:
   ```bash
   yt-dlp https://www.youtube.com/watch?v=xljhhqweR6I
   ```
4. User uploads the downloaded .mp4 file using the upload button
5. Extension sends file to `/detect/video` endpoint
6. Backend processes the video successfully

## Files Modified
1. ✅ `extension/src/sidebar/sidebar.js`
2. ✅ `extension/src/sidebar/sidebar-injector.js` (CRITICAL)
3. ✅ `extension/src/content/content.js`
4. ✅ `pipeline_one/backend/routers/image.py`
5. ✅ `pipeline_one/backend/routers/video.py` (already had fix)

## Next Steps
1. **Reload the extension** in Chrome
2. **Restart the backend** server
3. **Test all scenarios** above
4. If still seeing issues, check browser console for errors

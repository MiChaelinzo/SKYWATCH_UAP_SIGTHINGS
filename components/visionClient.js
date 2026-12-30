// Shared helpers for Sentinel Vision (photo / video frames / screen / camera).

export async function analyzeImages(images, question, source) {
  const response = await fetch('/api/vision', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ images, question, source }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(data?.error || 'Image analysis failed. Please try again.');
  }
  return data; // { message, model, provider, images, source }
}

// Downscale an image File to a JPEG data URL (max 1280px, keeps uploads small).
export function fileToDataUrl(file, maxDim = 1280) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read that image file.'));
    };
    img.src = url;
  });
}

// Capture the current frame of a <video> element as a JPEG data URL.
export function captureVideoFrame(video, maxDim = 1280) {
  if (!video || !video.videoWidth) throw new Error('No video frame available yet — wait a moment and retry.');
  const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.85);
}

// Extract up to `count` evenly spaced frames from a video File, client-side.
export function extractVideoFrames(file, count = 4) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';
    const frames = [];
    let times = [];
    let index = 0;

    const cleanup = () => URL.revokeObjectURL(url);
    video.onerror = () => {
      cleanup();
      reject(new Error('Could not read that video file (try MP4/WebM).'));
    };
    video.onloadedmetadata = () => {
      const duration = video.duration;
      if (!duration || !isFinite(duration)) {
        cleanup();
        reject(new Error('Could not determine video length.'));
        return;
      }
      const n = Math.min(count, Math.max(1, Math.floor(duration)));
      times = Array.from({ length: n }, (_, i) => (duration * (i + 0.5)) / n);
      video.currentTime = times[0];
    };
    video.onseeked = () => {
      try {
        frames.push(captureVideoFrame(video));
      } catch (e) {
        cleanup();
        reject(e);
        return;
      }
      index += 1;
      if (index < times.length) {
        video.currentTime = times[index];
      } else {
        cleanup();
        resolve(frames);
      }
    };
    video.src = url;
  });
}

export function VisionResult({ result, error, loading }) {
  if (loading) {
    return (
      <p className="text-cyber-yellow animate-neon-pulse font-sharetech text-xs uppercase tracking-widest mt-3">
        Sentinel Vision analysing…
      </p>
    );
  }
  if (error) {
    return <p className="text-cyber-pink font-sharetech text-xs mt-3">{error}</p>;
  }
  if (!result) return null;
  return (
    <div className="mt-3 border border-cyber-cyan/30 bg-cyber-darker/60 p-3">
      <p className="text-cyber-cyan text-xs uppercase tracking-widest mb-2">
        Sentinel Vision analysis{result.model ? ` · ${result.model}` : ''}
      </p>
      <p className="text-gray-300 font-sharetech text-sm whitespace-pre-wrap">{result.message}</p>
    </div>
  );
}

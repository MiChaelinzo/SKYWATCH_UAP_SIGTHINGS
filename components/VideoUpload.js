// components/VideoUpload.js
// Upload a video file -> extract frames in the browser -> Sentinel Vision.
"use client"

import { useState, useRef } from 'react';
import { analyzeImages, extractVideoFrames, VisionResult } from './visionClient';

function VideoUpload() {
    const [frames, setFrames] = useState([]);
    const [fileName, setFileName] = useState('');
    const [loading, setLoading] = useState(false);
    const [extracting, setExtracting] = useState(false);
    const [result, setResult] = useState(null);
    const [error, setError] = useState(null);
    const inputRef = useRef(null);

    const onFile = async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        setError(null);
        setResult(null);
        setFrames([]);
        setFileName(file.name);
        if (!file.type.startsWith('video/')) {
            setError('Please choose a video file (MP4/WebM).');
            return;
        }
        if (file.size > 200 * 1024 * 1024) {
            setError('Video is over 200MB — trim it first; only 4 frames are analysed.');
            return;
        }
        setExtracting(true);
        try {
            setFrames(await extractVideoFrames(file, 4));
        } catch (err) {
            setError(err.message);
        } finally {
            setExtracting(false);
        }
    };

    const analyze = async () => {
        if (!frames.length) return;
        setLoading(true);
        setError(null);
        setResult(null);
        try {
            setResult(await analyzeImages(
                frames,
                'These are frames extracted in order from a video of a possible UAP. Assess the object across frames: shape, lights, movement between frames, and mundane explanations.',
                'video-frames'
            ));
        } catch (err) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    };

    return (
        <div>
            <h3 className="text-sm font-sharetech text-cyber-yellow uppercase tracking-widest mb-3">▸ Video Upload → Frame Analysis</h3>
            <input ref={inputRef} type="file" accept="video/*" className="hidden" onChange={onFile} />
            <div className="flex flex-wrap gap-2 mb-2">
                <button className="cyber-btn text-sm py-1 px-4" onClick={() => inputRef.current?.click()}>
                    Choose Video
                </button>
                {frames.length > 0 && (
                    <button className="cyber-btn text-sm py-1 px-4" onClick={analyze} disabled={loading}>
                        {loading ? 'Analysing…' : `Analyse ${frames.length} Frames`}
                    </button>
                )}
            </div>
            {fileName && <p className="text-xs text-gray-500 font-sharetech">{fileName}</p>}
            {extracting && (
                <p className="text-cyber-yellow font-sharetech text-xs uppercase tracking-widest mt-2">Extracting frames…</p>
            )}
            {frames.length > 0 && (
                <div className="grid grid-cols-4 gap-1 mt-2">
                    {frames.map((f, i) => (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img key={i} src={f} alt={`Video frame ${i + 1}`} className="border border-cyber-yellow/30 w-full" />
                    ))}
                </div>
            )}
            <p className="text-xs text-gray-600 mt-2 font-sharetech">
                Frames are extracted in your browser — the video itself is never uploaded, only up to 4 still frames for analysis.
            </p>
            <VisionResult result={result} error={error} loading={loading} />
        </div>
    );
}

export default VideoUpload;

// components/ScreenShare.js
// Real screen capture -> frame -> Sentinel Vision analysis.
// (Local only: your screen is never sent anywhere except the single
// frame you choose to analyse. This is not remote screen sharing.)
"use client"

import { useState, useRef } from 'react';
import { analyzeImages, captureVideoFrame, VisionResult } from './visionClient';

function ScreenShare() {
    const [isSharing, setIsSharing] = useState(false);
    const [loading, setLoading] = useState(false);
    const [result, setResult] = useState(null);
    const [error, setError] = useState(null);
    const streamRef = useRef(null);
    const videoRef = useRef(null);

    const stop = () => {
        if (streamRef.current) {
            streamRef.current.getTracks().forEach((t) => t.stop());
            streamRef.current = null;
        }
        if (videoRef.current) videoRef.current.srcObject = null;
        setIsSharing(false);
    };

    const start = async () => {
        setError(null);
        if (!navigator.mediaDevices?.getDisplayMedia) {
            setError('Screen capture is not supported in this browser (try desktop Chrome/Edge/Firefox).');
            return;
        }
        try {
            const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
            streamRef.current = stream;
            setIsSharing(true);
            setTimeout(() => {
                if (videoRef.current) videoRef.current.srcObject = stream;
            }, 50);
            stream.getVideoTracks()[0].onended = stop;
        } catch (e) {
            if (e.name !== 'NotAllowedError') setError('Could not start screen capture: ' + e.message);
        }
    };

    const analyzeFrame = async () => {
        setLoading(true);
        setError(null);
        setResult(null);
        try {
            const frame = captureVideoFrame(videoRef.current);
            setResult(await analyzeImages([frame], 'Analyse this screen-capture frame. If it shows a possible UAP/UFO photo or video still, assess it; otherwise describe what is shown.', 'screen-share'));
        } catch (e) {
            setError(e.message);
        } finally {
            setLoading(false);
        }
    };

    return (
        <div>
            <h3 className="text-sm font-sharetech text-cyber-cyan uppercase tracking-widest mb-3">▸ Screen Capture → AI Analysis</h3>
            <div className="flex flex-wrap gap-2 mb-2">
                {!isSharing ? (
                    <button className="cyber-btn text-sm py-1 px-4" onClick={start}>Share Screen</button>
                ) : (
                    <>
                        <button className="cyber-btn text-sm py-1 px-4" onClick={analyzeFrame} disabled={loading}>
                            {loading ? 'Analysing…' : 'Analyse Current Frame'}
                        </button>
                        <button className="relative px-4 py-1 font-rajdhani font-bold uppercase tracking-wider text-cyber-dark bg-cyber-yellow border border-cyber-yellow hover:bg-cyber-yellow/80 transition-all text-sm" onClick={stop}>
                            Stop
                        </button>
                    </>
                )}
            </div>
            {isSharing && (
                <video ref={videoRef} autoPlay muted playsInline className="border border-cyber-cyan/30 w-full" />
            )}
            <p className="text-xs text-gray-600 mt-2 font-sharetech">
                Show a UFO photo/video on your screen, then analyse a frame with Sentinel Vision. Local capture only — nothing is streamed to anyone.
            </p>
            <VisionResult result={result} error={error} loading={loading} />
        </div>
    );
}

export default ScreenShare;

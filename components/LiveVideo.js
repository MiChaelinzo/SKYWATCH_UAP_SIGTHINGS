// components/LiveVideo.js
// Real camera preview -> snapshot -> Sentinel Vision analysis.
// (Local only: no remote video chat; only the snapshot you choose
// to analyse leaves your device.)
"use client"

import { useState, useRef, useEffect } from 'react';
import { analyzeImages, captureVideoFrame, VisionResult } from './visionClient';

function LiveVideo() {
    const [isOn, setIsOn] = useState(false);
    const [loading, setLoading] = useState(false);
    const [result, setResult] = useState(null);
    const [error, setError] = useState(null);
    const [snapshot, setSnapshot] = useState(null);
    const streamRef = useRef(null);
    const videoRef = useRef(null);

    const stop = () => {
        if (streamRef.current) {
            streamRef.current.getTracks().forEach((t) => t.stop());
            streamRef.current = null;
        }
        if (videoRef.current) videoRef.current.srcObject = null;
        setIsOn(false);
    };

    useEffect(() => stop, []);

    const start = async () => {
        setError(null);
        if (!navigator.mediaDevices?.getUserMedia) {
            setError('Camera is not supported in this browser.');
            return;
        }
        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: 'environment' },
                audio: false,
            });
            streamRef.current = stream;
            setIsOn(true);
            setTimeout(() => {
                if (videoRef.current) videoRef.current.srcObject = stream;
            }, 50);
        } catch (e) {
            setError(e.name === 'NotAllowedError'
                ? 'Camera permission denied. Allow camera access in your browser to use this.'
                : 'Could not start camera: ' + e.message);
        }
    };

    const analyzeSnapshot = async () => {
        setLoading(true);
        setError(null);
        setResult(null);
        try {
            const frame = captureVideoFrame(videoRef.current);
            setSnapshot(frame);
            setResult(await analyzeImages([frame], 'Analyse this camera snapshot for anything unusual in the sky. Weigh mundane explanations first.', 'camera'));
        } catch (e) {
            setError(e.message);
        } finally {
            setLoading(false);
        }
    };

    return (
        <div>
            <h3 className="text-sm font-sharetech text-cyber-pink uppercase tracking-widest mb-3">▸ Camera Snapshot → AI Analysis</h3>
            <div className="flex flex-wrap gap-2 mb-2">
                {!isOn ? (
                    <button className="cyber-btn text-sm py-1 px-4" onClick={start}>Start Camera</button>
                ) : (
                    <>
                        <button className="cyber-btn text-sm py-1 px-4" onClick={analyzeSnapshot} disabled={loading}>
                            {loading ? 'Analysing…' : 'Snapshot & Analyse'}
                        </button>
                        <button className="relative px-4 py-1 font-rajdhani font-bold uppercase tracking-wider text-white bg-cyber-pink border border-cyber-pink hover:bg-cyber-pink/80 transition-all text-sm" onClick={stop}>
                            Stop Camera
                        </button>
                    </>
                )}
            </div>
            {isOn && (
                <video ref={videoRef} autoPlay muted playsInline className="border border-cyber-pink/30 w-full" />
            )}
            {snapshot && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={snapshot} alt="Analysed camera snapshot" className="border border-cyber-pink/30 w-full mt-2" />
            )}
            <p className="text-xs text-gray-600 mt-2 font-sharetech">
                Point your camera at the sky and let Sentinel Vision assess a snapshot. Local preview only — no video call.
            </p>
            <VisionResult result={result} error={error} loading={loading} />
        </div>
    );
}

export default LiveVideo;

// components/AudioRecorder.js
// Voice note recording (local playback) + live browser speech-to-text
// where supported, so a spoken sighting report becomes text you can
// paste into Sentinel chat. Audio itself is not uploaded.
"use client"

import { useState, useRef, useEffect } from 'react';

function AudioRecorder() {
    const [isRecording, setIsRecording] = useState(false);
    const [audioURL, setAudioURL] = useState(null);
    const [transcript, setTranscript] = useState('');
    const [error, setError] = useState(null);
    const [speechSupported, setSpeechSupported] = useState(false);
    const mediaRecorder = useRef(null);
    const audioChunks = useRef([]);
    const recognitionRef = useRef(null);

    useEffect(() => {
        setSpeechSupported(Boolean(window.SpeechRecognition || window.webkitSpeechRecognition));
    }, []);

    const startRecording = async () => {
        setError(null);
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            mediaRecorder.current = new MediaRecorder(stream);
            mediaRecorder.current.ondataavailable = (event) => {
                if (event.data.size > 0) audioChunks.current.push(event.data);
            };
            mediaRecorder.current.onstop = () => {
                const audioBlob = new Blob(audioChunks.current, { type: 'audio/webm' });
                setAudioURL(URL.createObjectURL(audioBlob));
                audioChunks.current = [];
                stream.getTracks().forEach((track) => track.stop());
            };
            audioChunks.current = [];
            mediaRecorder.current.start();
            setIsRecording(true);

            const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
            if (Recognition) {
                const recognition = new Recognition();
                recognition.continuous = true;
                recognition.interimResults = true;
                recognition.onresult = (event) => {
                    let text = '';
                    for (const result of event.results) text += result[0].transcript;
                    setTranscript(text);
                };
                recognition.onerror = () => {};
                recognitionRef.current = recognition;
                try { recognition.start(); } catch (e) { /* already running */ }
            }
        } catch (e) {
            setError(e.name === 'NotAllowedError'
                ? 'Microphone permission denied. Allow microphone access in your browser to record.'
                : 'Could not start recording: ' + e.message);
        }
    };

    const stopRecording = () => {
        if (mediaRecorder.current && mediaRecorder.current.state === 'recording') {
            mediaRecorder.current.stop();
        }
        if (recognitionRef.current) {
            try { recognitionRef.current.stop(); } catch (e) { /* noop */ }
            recognitionRef.current = null;
        }
        setIsRecording(false);
    };

    return (
        <div>
            <h3 className="text-sm font-sharetech text-cyber-yellow uppercase tracking-widest mb-3">▸ Voice Report</h3>
            <div className="flex flex-wrap items-center gap-3">
                {!isRecording ? (
                    <button className="cyber-btn text-sm py-1 px-4" onClick={startRecording}>
                        Start Recording
                    </button>
                ) : (
                    <button
                        className="relative px-4 py-1 font-rajdhani font-bold uppercase tracking-wider text-white bg-cyber-pink border border-cyber-pink hover:bg-cyber-pink/80 transition-all text-sm"
                        onClick={stopRecording}
                    >
                        ● Stop Recording
                    </button>
                )}
                {audioURL && <audio src={audioURL} controls className="block max-w-full" />}
            </div>
            {transcript && (
                <div className="mt-3 border border-cyber-yellow/30 bg-cyber-darker/60 p-3">
                    <p className="text-cyber-yellow text-xs uppercase tracking-widest mb-1">Transcript — copy into Sentinel chat</p>
                    <p className="text-gray-300 font-sharetech text-sm">{transcript}</p>
                </div>
            )}
            {error && <p className="text-cyber-pink font-sharetech text-xs mt-2">{error}</p>}
            <p className="text-xs text-gray-600 mt-2 font-sharetech">
                {speechSupported
                    ? 'Record a spoken sighting report; live speech-to-text runs in your browser. Audio stays on your device.'
                    : 'Record and play back a voice report. Live transcription needs Chrome/Edge; audio stays on your device.'}
            </p>
        </div>
    );
}

export default AudioRecorder;

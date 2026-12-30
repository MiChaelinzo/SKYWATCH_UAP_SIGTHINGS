'use client'

import { useState, useRef } from 'react'
import axios from 'axios'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

import { analyzeImages, fileToDataUrl } from './visionClient';

export default function Chat() {
    const [input, setInput] = useState('');
    const [messages, setMessages] = useState([]);
    const [loading, setLoading] = useState(false);
    const [selectedModel, setSelectedModel] = useState('sentinel-free-auto');
    const [image, setImage] = useState(null);
    const [imageName, setImageName] = useState('');
    const fileInputRef = useRef(null);
    const [proCode, setProCode] = useState(() =>
        typeof window !== 'undefined' ? localStorage.getItem('skywatch-pro-code') || '' : ''
    );

    const Models = [
        { value: 'sentinel-free-auto', label: 'Sentinel Free (auto)' },
        { value: 'sentinel-pro', label: 'Sentinel Pro — donors' }
    ];

    const handleImage = async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
            setMessages((prev) => [...prev, { user: file.name, ai: 'Please choose a JPG, PNG or WebP image.' }]);
            return;
        }
        if (file.size > 4 * 1024 * 1024) {
            setMessages((prev) => [...prev, { user: file.name, ai: 'Image is over 4MB — please resize or compress it first.' }]);
            return;
        }
        try {
            setImage(await fileToDataUrl(file));
            setImageName(file.name);
        } catch (err) {
            setMessages((prev) => [...prev, { user: file.name, ai: err.message }]);
        }
    };

    const handleSend = async () => {
        const question = input.trim();
        if ((!question && !image) || loading) return;
        setLoading(true);
        setInput('');
        const attachedImage = image;
        const attachedName = imageName;
        setImage(null);
        setImageName('');

        try {
            if (attachedImage) {
                const result = await analyzeImages(
                    [attachedImage],
                    question || 'Analyse this image for a possible UAP sighting.',
                    'photo-upload'
                );
                setMessages((prev) => [...prev, {
                    user: (question || 'Analyse this image') + ` [photo: ${attachedName}]`,
                    ai: result.message,
                    image: attachedImage,
                }]);
                return;
            }
            const history = messages.flatMap((msg) => [
                { role: 'user', content: msg.user },
                { role: 'assistant', content: msg.ai }
            ]);
            const response = await axios.post('/api/chat', {
                question,
                messages: history,
                model: selectedModel,
                proCode: selectedModel === 'sentinel-pro' ? proCode.trim() : undefined
            });
            setMessages((prev) => [...prev, { user: question, ai: response.data.message }]);
        } catch (error) {
            console.error('Error sending message:', error);
            const detail = error.response?.data?.error || error.message;
            setMessages((prev) => [...prev, {
                user: question || `Analyse this image [photo: ${attachedName}]`,
                ai: detail || "Error: Could not send message. Please try again in a minute.",
                image: attachedImage || undefined,
            }]);
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="flex flex-col p-4">
            {/* AI Chat Section */}
            <div className="mb-8">
                <div className="overflow-y-auto h-96 border border-cyber-yellow/30 p-4 mb-4 bg-cyber-darker/50 font-sharetech text-sm">
                    {messages.length === 0 && (
                        <div className="text-gray-600 text-center py-8 uppercase tracking-widest text-xs">
                            // Awaiting transmission...
                        </div>
                    )}
                    {messages.map((msg, index) => (
                        <div key={index} className="my-4">
                            <div className="mb-2">
                                <span className="text-cyber-cyan text-xs uppercase tracking-widest">User &gt;</span>
                                <span className="text-gray-300 ml-2">{msg.user}</span>
                            </div>
                            {msg.image && (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={msg.image} alt="Uploaded sighting" className="border border-cyber-cyan/30 max-w-xs my-2" />
                            )}
                            <div>
                                <span className="text-cyber-yellow text-xs uppercase tracking-widest">SkyWatch AI &gt;</span>
                                <span className="text-gray-300 ml-2 whitespace-pre-wrap">{msg.ai}</span>
                            </div>
                            <div className="cyber-divider mt-3 opacity-30"></div>
                        </div>
                    ))}
                    {loading && (
                        <div className="my-4 text-cyber-yellow animate-neon-pulse font-sharetech text-xs uppercase tracking-widest">
                            Processing neural response...
                        </div>
                    )}
                </div>

                <input
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleSend()}
                    placeholder="Enter query..."
                    className="cyber-input w-full mb-3"
                    disabled={loading}
                />

                <div className="mt-1 mb-3">
                    <label className="text-xs font-sharetech text-cyber-cyan uppercase tracking-[0.2em] mb-1 block">Select Model</label>
                    <Select defaultValue={selectedModel} onValueChange={setSelectedModel}>
                        <SelectTrigger className="border-cyber-yellow/30 bg-cyber-darker text-cyber-yellow font-sharetech">
                            <SelectValue placeholder="Select Model" />
                        </SelectTrigger>
                        <SelectContent className="bg-cyber-darker border-cyber-yellow/30">
                            <SelectGroup label="Models">
                                {Models.map((model) => (
                                    <SelectItem key={model.value} value={model.value} className="text-gray-300 font-sharetech hover:text-cyber-yellow">
                                        {model.label}
                                    </SelectItem>
                                ))}
                            </SelectGroup>
                        </SelectContent>
                    </Select>
                </div>

                {selectedModel === 'sentinel-pro' && (
                    <div className="mb-3">
                        <label className="text-xs font-sharetech text-cyber-pink uppercase tracking-[0.2em] mb-1 block">Donor Access Code</label>
                        <input
                            value={proCode}
                            onChange={(e) => {
                                setProCode(e.target.value);
                                localStorage.setItem('skywatch-pro-code', e.target.value);
                            }}
                            placeholder="Code from Michael after donating…"
                            className="cyber-input w-full"
                        />
                        <p className="text-gray-500 text-xs font-sharetech mt-1">
                            No code yet? <a href="/Donate" className="text-cyber-pink underline">Donate</a> to support SkyWatch, then ask Michael for your Pro code. See <a href="/Pro" className="text-cyber-cyan underline">what Pro includes</a>.
                        </p>
                    </div>
                )}

                <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={handleImage} />
                {image && (
                    <div className="mb-3 flex items-center gap-3">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={image} alt="Image to analyse" className="border border-cyber-cyan/40 h-20" />
                        <div>
                            <p className="text-gray-400 font-sharetech text-xs">{imageName}</p>
                            <button className="text-cyber-pink font-sharetech text-xs underline" onClick={() => { setImage(null); setImageName(''); }}>
                                Remove image
                            </button>
                        </div>
                    </div>
                )}
                <div className="flex flex-wrap gap-2">
                <button
                    className="cyber-btn"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={loading}
                >
                    📷 Attach Photo
                </button>
                <button
                    onClick={handleSend}
                    className={`cyber-btn ${loading ? 'opacity-50 cursor-not-allowed' : ''}`}
                    disabled={loading}
                >
                    {image ? 'Analyse Photo' : 'Transmit'}
                </button>
                </div>
                <p className="text-xs text-gray-600 mt-2 font-sharetech">
                    Attach a UFO/UAP photo (JPG/PNG/WebP, max 4MB) and Sentinel Vision will assess shape, lights and mundane explanations. It never claims proof of alien craft.
                </p>
            </div>

        </div>
    );
}

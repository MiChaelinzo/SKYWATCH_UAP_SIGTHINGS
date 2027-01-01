"use client"

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import PayPalSubscribe from '../../components/PayPalSubscribe';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export default function ProPage() {
    const [stats, setStats] = useState(null);
    const [statsError, setStatsError] = useState(false);

    useEffect(() => {
        fetch('/api/hotspots')
            .then((r) => r.json())
            .then((d) => (d.status === 'success' ? setStats(d) : setStatsError(true)))
            .catch(() => setStatsError(true));
    }, []);

    const maxState = stats?.byState?.[0]?.reports || 1;
    const maxMonth = Math.max(...(stats?.byMonth?.map((m) => m.reports) || [1]));

    return (
        <div className="py-10 px-4 max-w-4xl mx-auto">
            <div className="grid place-items-center pb-6">
                <div className="flex items-center gap-2 mb-2">
                    <span className="status-online"></span>
                    <span className="text-xs font-sharetech text-cyber-pink uppercase tracking-[0.3em]">Supporter Tier</span>
                </div>
                <h1 className="text-4xl md:text-5xl text-center text-cyber-yellow font-orbitron font-bold text-glow-yellow">
                    SENTINEL <span className="text-cyber-pink">PRO</span>
                </h1>
                <p className="text-gray-500 font-sharetech text-sm uppercase tracking-widest mt-2 text-center">
                    Map, News, Add Sighting, Official Releases and stronger AI — $4.99/month, cancel anytime
                </p>
                <div className="cyber-divider w-64 my-4"></div>
            </div>

            <div className="cyber-card p-6 mb-6">
                <h2 className="text-xl font-orbitron text-cyber-cyan uppercase tracking-wider mb-3">What Pro unlocks</h2>
                <ul className="space-y-2 text-gray-300 font-rajdhani text-lg">
                    <li>▸ <strong className="text-cyber-yellow">Stronger model</strong> — NVIDIA Nemotron 3.5 Super instead of the free auto-router</li>
                    <li>▸ <strong className="text-cyber-yellow">Longer, deeper answers</strong> — roughly 2.5× the response length</li>
                    <li>▸ <strong className="text-cyber-yellow">Deeper database grounding</strong> — up to 30 matching sighting records analysed per question instead of 15</li>
                    <li>▸ <strong className="text-cyber-yellow">Pattern analysis</strong> — Sentinel compares shapes, places and eras across records</li>
                    <li>▸ <strong className="text-cyber-yellow">Global Map</strong> — clustered sightings map, Pro only</li>
                    <li>▸ <strong className="text-cyber-yellow">News Feed</strong> — latest UAP/UFO intelligence reports, Pro only</li>
                    <li>▸ <strong className="text-cyber-yellow">Add Sighting</strong> — file reports, Pro only to protect data quality from spam</li>
                    <li>▸ <strong className="text-cyber-yellow">Official Releases</strong> — government releases and programmes, Pro only</li>
                </ul>
                <p className="text-gray-400 font-rajdhani mt-4 mb-4">
                    How it works: subscribe below via PayPal for <strong className="text-cyber-cyan">$4.99/month</strong> (cancel anytime in PayPal),
                    then claim your unique Pro code with your PayPal email.
                    Enter the code once on Map, News or in the <Link href="/Chat" className="text-cyber-cyan underline">AI Chat</Link> and it stays saved on your device.
                    Each subscriber gets a unique code tied to their subscription; cancelled subscriptions lose access.
                </p>
                <PayPalSubscribe />
            </div>

            <div className="cyber-card p-6">
                <h2 className="text-xl font-orbitron text-cyber-cyan uppercase tracking-wider mb-2">Hotspot Forecast</h2>
                <p className="text-gray-500 font-sharetech text-xs uppercase tracking-widest mb-4">
                    Historical report patterns — statistics, not alien prediction
                </p>
                {statsError && <p className="text-gray-400 font-rajdhani">Statistics temporarily unavailable. Try again shortly.</p>}
                {!stats && !statsError && <p className="text-gray-400 font-sharetech text-sm animate-pulse">Crunching the database…</p>}
                {stats && (
                    <>
                        <p className="text-gray-400 font-rajdhani mb-4">
                            Based on {Number(stats.totalReports).toLocaleString()} reports in the SkyWatch database.
                            Places and months below are where reports have clustered <em>historically</em> — more reports
                            can mean more witnesses, more people, or more reporting, not more visitors.
                        </p>
                        <h3 className="text-cyber-yellow font-orbitron uppercase tracking-wider text-sm mb-2">Top reporting states / provinces</h3>
                        <div className="space-y-1 mb-6">
                            {stats.byState.map((s) => (
                                <div key={s.state} className="flex items-center gap-3 font-sharetech text-sm">
                                    <span className="w-10 text-cyber-cyan">{s.state}</span>
                                    <div className="h-3 bg-cyber-cyan/60" style={{ width: `${Math.max(2, (s.reports / maxState) * 60)}%` }}></div>
                                    <span className="text-gray-400">{Number(s.reports).toLocaleString()}</span>
                                </div>
                            ))}
                        </div>
                        <h3 className="text-cyber-yellow font-orbitron uppercase tracking-wider text-sm mb-2">Reports by month of year</h3>
                        <div className="space-y-1">
                            {stats.byMonth.map((m) => (
                                <div key={m.month} className="flex items-center gap-3 font-sharetech text-sm">
                                    <span className="w-10 text-cyber-cyan">{MONTHS[m.month - 1]}</span>
                                    <div className="h-3 bg-cyber-yellow/60" style={{ width: `${Math.max(2, (m.reports / maxMonth) * 60)}%` }}></div>
                                    <span className="text-gray-400">{Number(m.reports).toLocaleString()}</span>
                                </div>
                            ))}
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}

"use client"

import React from 'react';
import { dataTableColumns } from './columns';
import { SightingsBrowser } from '@/components/SightingsBrowser';

export default function Page() {
  return (
    <div className="py-10 px-4">
      <div className="grid place-items-center">
        <div className="flex items-center gap-2 mb-2">
          <span className="status-online"></span>
          <span className="text-xs font-sharetech text-cyber-pink uppercase tracking-[0.3em]">HATCH Archive</span>
        </div>
        <h1 className="text-4xl md:text-5xl text-center text-cyber-yellow font-orbitron font-bold text-glow-yellow">
          ALL SIGHTINGS <span className="text-cyber-pink text-glow-pink">HATCH</span>
        </h1>
        <div className="cyber-divider w-64 my-4"></div>

        <p className="text-sm text-center text-gray-400 font-rajdhani max-w-2xl">
          Larry Hatch, a computer programmer, built one of the most extensive UAP/UFO sighting databases:{' '}
          <a href="https://tinyurl.com/2p95d7ts" target="_blank" rel="noopener noreferrer" className="text-cyber-cyan hover:text-glow-cyan transition-all">
            Larry Hatch Archive
          </a>
        </p>
        <p className="text-sm text-center text-gray-500 font-sharetech uppercase tracking-widest mt-2 mb-6">
          Search &amp; scroll for detailed reports
        </p>
      </div>

      <SightingsBrowser dataset="hatch" columns={dataTableColumns} searchPlaceholder="Search location or description across all records" />
    </div>
  );
}

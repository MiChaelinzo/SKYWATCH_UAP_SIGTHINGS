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
          <span className="text-xs font-sharetech text-cyber-cyan uppercase tracking-[0.3em]">Beta Channel</span>
        </div>
        <h1 className="text-4xl md:text-5xl text-center text-cyber-yellow font-orbitron font-bold text-glow-yellow">
          ALL SIGHTINGS <span className="text-cyber-cyan text-glow-cyan">β</span>
        </h1>
        <div className="cyber-divider w-64 my-4"></div>
      </div>

      <p className="text-sm text-center text-gray-500 font-sharetech uppercase tracking-widest mb-6">
        Search &amp; scroll for detailed reports
      </p>

      <SightingsBrowser dataset="updb" columns={dataTableColumns} searchPlaceholder="Search city, country or description across all records" />
    </div>
  );
}

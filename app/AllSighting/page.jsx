"use client"

import React from 'react';
import { dataTableColumns } from './columns';
import { SightingsBrowser } from '@/components/SightingsBrowser';

export default function Page() {
  return (
    <>
      <div className="py-10 px-4">
        <div className="grid place-items-center">
          <div className="flex items-center gap-2 mb-2">
            <span className="status-online"></span>
            <span className="text-xs font-sharetech text-cyber-cyan uppercase tracking-[0.3em]">Database Connected</span>
          </div>
          <h1 className="text-4xl md:text-5xl text-center text-cyber-yellow font-orbitron font-bold text-glow-yellow">
            ALL SIGHTINGS
          </h1>
          <div className="cyber-divider w-64 my-4"></div>
        </div>
        <p className="text-sm text-center text-gray-500 font-sharetech uppercase tracking-widest mb-6">
          Main + UPDB + HATCH + GEIPAN + Blue Book datasets, source-labelled — search &amp; scroll all records
        </p>

        <SightingsBrowser dataset="all" columns={dataTableColumns} searchPlaceholder="Search city, shape or description across all datasets" />

      </div>
      <div className="mx-4 md:mx-8 mt-8">
        <div className="cyber-divider mb-4"></div>
        <p className="text-xs text-gray-600 font-sharetech leading-relaxed" id="footnote-1">
          <span className="text-cyber-yellow/50 uppercase tracking-widest">// NOTICE:</span> SkyWatch compiles reported UAP sightings.
          Eyewitness accounts may be influenced by misidentification, atmospheric conditions, or perceptual limitations.
        </p>
      </div>
    </>
  );
}

"use client";

import dynamic from "next/dynamic";

// The SDK packages register their globals when imported. Leave them out of
// the initial client bundle so pages configured with script tags load one copy.
export default dynamic(() => import("./OpenObserveTelemetry"), { ssr: false });

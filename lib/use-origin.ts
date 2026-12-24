"use client";

import { useSyncExternalStore } from "react";

const noChanges = () => () => undefined;
/** The address of this site. While the page is built nobody knows it yet. */
export const useOrigin = () => useSyncExternalStore(noChanges, () => window.location.origin, () => "https://yourdomain.com");

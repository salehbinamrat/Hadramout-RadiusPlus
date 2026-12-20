'use client';

import { SUWAYRI_CENTER, SUWAYRI_ZOOM } from '@/lib/tracking-default-map';

import React, { useState, useEffect, useMemo } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Polyline, ZoomControl, useMap } from 'react-leaflet';
import MarkerClusterGroup from 'react-leaflet-cluster';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { apiAdmin } from '@/lib/api';

import markerIcon2x from 'leaflet/dist/images/marker-icon-2x.png';
import markerIcon from 'leaflet/dist/images/marker-icon.png';
import markerShadow from 'leaflet/dist/images/marker-shadow.png';

// Fix default marker icons
// _getIconUrl is an internal Leaflet property not exposed in types
delete (L.Icon.Default.prototype as unknown as { _getIconUrl?: unknown })._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: markerIcon2x.src,
  iconUrl: markerIcon.src,
  shadowUrl: markerShadow.src,
});

export interface MapEntity {
  id: string;
  type: 'OLT' | 'OTB' | 'JOINT_CLOSURE' | 'ODC' | 'ODP' | 'CUSTOMER' | 'ROUTER';
  code?: string;
  username?: string;
  name: string;
  latitude: number;
  longitude: number;
  status: string;
  address?: string | null;
  metadata?: Record<string, unknown>;
  package?: string;
  speed?: string;
  odpId?: string | null;
  odpName?: string;
}

/** A connection line to render as a polyline on the map */
export interface ConnectionLine {
  id: string;
  from: { id: string; type: string; name: string; lat: number; lng: number };
  to: { id: string; type: string; name: string; lat: number; lng: number };
  cableName: string;
  segmentCount: number;
  tubeCount: number;
  coresPerTube: number;
  totalCores: number;
  lengthMeters: number;
  color: string;
  /** Drawn from stored parent links (no cable segment) */
  derived?: boolean;
}

interface UnifiedNetworkMapProps {
  filters: {
    types: string[];
    status: string[];
    search: string;
  };
  onEntityClick?: (entity: MapEntity) => void;
  entities: MapEntity[];
  canReadSettings: boolean;
  /** Connection lines to render as polylines */
  connections?: ConnectionLine[];
  /** Whether to show connection lines */
  showConnections?: boolean;
  /** When set, map flies to this location */
  flyToLocation?: { lat: number; lng: number } | null;
  /** If set, show a pulsing dot for the user's GPS location */
  userLocation?: { lat: number; lng: number } | null;
  /** Active basemap layer (controlled by the page toolbar) */
  mapLayer?: BasemapKey;
}

function FlyToController({ location }: { location: { lat: number; lng: number } | null | undefined }) {
  const map = useMap();
  useEffect(() => {
    if (location) {
      map.flyTo([location.lat, location.lng], 16, { duration: 1.5 });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location]);
  return null;
}

const createCustomIcon = (type: string, status: string) => {
  let color = '#6366f1'; // Default indigo
  let iconSymbol = '●';

  switch (type) {
    case 'ROUTER':
      color = '#f59e0b'; // Amber
      iconSymbol = '◈';
      break;
    case 'OLT':
      color = '#8b5cf6'; // Purple
      iconSymbol = '⬟';
      break;
    case 'OTB':
      color = '#3B82F6'; // Blue
      iconSymbol = '◇';
      break;
    case 'JOINT_CLOSURE':
      color = '#a855f7'; // Light purple
      iconSymbol = '◆';
      break;
    case 'ODC':
      color = '#06b6d4'; // Cyan
      iconSymbol = '■';
      break;
    case 'ODP':
      color = '#10b981'; // Green
      iconSymbol = '▲';
      break;
    case 'CUSTOMER':
      // Customer colors based on status
      if (status === 'active') color = '#22c55e'; // Green
      else if (status === 'isolated') color = '#ef4444'; // Red
      else color = '#6b7280'; // Gray (offline)
      iconSymbol = '👤';
      break;
  }

  // Dim color for inactive status (infrastructure)
  if (type !== 'CUSTOMER' && status !== 'active') {
    color = '#6b7280'; // Gray for inactive
  }

  const iconHtml = `
    <div style="
      background-color: ${color};
      width: 32px;
      height: 32px;
      border-radius: 50% 50% 50% 0;
      transform: rotate(-45deg);
      border: 3px solid white;
      box-shadow: 0 2px 4px rgba(0,0,0,0.3);
      display: flex;
      align-items: center;
      justify-content: center;
    ">
      <span style="
        color: white;
        font-size: 16px;
        font-weight: bold;
        transform: rotate(45deg);
      ">${iconSymbol}</span>
    </div>
  `;

  return L.divIcon({
    html: iconHtml,
    className: 'custom-marker',
    iconSize: [32, 32],
    iconAnchor: [16, 32],
    popupAnchor: [0, -32],
  });
};

export type BasemapKey = 'street' | 'satellite' | 'topo' | 'dark';

const BASEMAPS: Record<BasemapKey, { url: string; attribution: string }> = {
  street: {
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  },
  satellite: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: '&copy; <a href="https://www.esri.com/">Esri</a> World Imagery',
  },
  topo: {
    url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://opentopomap.org">OpenTopoMap</a>',
  },
  dark: {
    url: 'https://tiles.stadiamaps.com/tiles/alidade_smooth_dark/{z}/{x}/{y}{r}.png',
    attribution: '&copy; <a href="https://stadiamaps.com/">Stadia Maps</a>',
  },
};

export default function UnifiedNetworkMap({
  filters, onEntityClick, entities, canReadSettings,
  connections, showConnections,
  flyToLocation, userLocation,
  mapLayer = 'street',
}: UnifiedNetworkMapProps) {
  // Default center - will be overridden by map settings from API
  const [mapCenter, setMapCenter] = useState<[number, number]>(SUWAYRI_CENTER);
  const [mapZoom, setMapZoom] = useState(SUWAYRI_ZOOM);

  // Fetch map settings (center + zoom) from admin settings
  useEffect(() => {
    if (!canReadSettings) return;
    apiAdmin<{ settings?: { defaultLat: number; defaultLon: number; defaultZoom: number } } | null>('/api/settings/map')
      .then(data => {
        if (data?.settings) {
          setMapCenter([data.settings.defaultLat, data.settings.defaultLon]);
          setMapZoom(data.settings.defaultZoom);
        }
      })
      .catch(() => {}); // silently fall back to defaults
  }, [canReadSettings]);

  /**
   * Filter entities based on active filters
   */
  const filteredEntities = useMemo(() => {
    return entities.filter(entity => {
      // Filter by type
      if (!filters.types.includes(entity.type)) return false;

      // Filter by status — only hide statuses the panel actually offers.
      // Devices with other status values (e.g. 'planned') must not silently
      // disappear from the unified map while still showing on the network map.
      const statusLower = (entity.status || '').toLowerCase();
      const KNOWN_FILTER_STATUSES = ['active', 'inactive', 'maintenance', 'damaged', 'isolated', 'offline'];
      if (
        KNOWN_FILTER_STATUSES.includes(statusLower) &&
        !filters.status.some(s => s.toLowerCase() === statusLower)
      ) return false;

      // Filter by search text
      if (filters.search) {
        const searchLower = filters.search.toLowerCase();
        const nameMatch = entity.name?.toLowerCase().includes(searchLower);
        const codeMatch = entity.code?.toLowerCase().includes(searchLower);
        const addressMatch = entity.address?.toLowerCase().includes(searchLower);
        
        if (!nameMatch && !codeMatch && !addressMatch) return false;
      }

      return true;
    });
  }, [entities, filters]);

  const entityById = useMemo(
    () => new Map(entities.map((e) => [e.type + ':' + e.id, e])),
    [entities],
  );

  const statusPill = (status: string) => {
    const s = (status || '').toLowerCase();
    const cls =
      s === 'active' || s === 'online' ? 'bg-green-100 text-green-800' :
      s === 'maintenance' ? 'bg-amber-100 text-amber-800' :
      s === 'isolated' || s === 'damaged' || s === 'offline' ? 'bg-red-100 text-red-800' :
      'bg-gray-100 text-gray-700';
    return (
      <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-semibold ${cls}`}>
        {(status || 'unknown').toUpperCase()}
      </span>
    );
  };

  const popupRow = (label: string, value?: string | number | null) => {
    if (value === undefined || value === null || String(value).trim() === '') return null;
    return (
      <div className="flex text-sm" key={label}>
        <span className="w-24 shrink-0 text-gray-500 font-medium">{label}</span>
        <span className="text-gray-800">{value}</span>
      </div>
    );
  };

  const TYPE_GRADIENT: Record<string, string> = {
    ROUTER: 'from-amber-500 to-amber-600',
    OLT: 'from-violet-500 to-violet-600',
    OTB: 'from-blue-500 to-blue-600',
    JOINT_CLOSURE: 'from-purple-500 to-purple-600',
    ODC: 'from-cyan-500 to-cyan-600',
    ODP: 'from-emerald-500 to-emerald-600',
    CUSTOMER: 'from-sky-500 to-sky-600',
  };

  const renderEntityPopup = (entity: MapEntity) => {
    const meta = (entity.metadata ?? {}) as Record<string, unknown>;
    const upstreamType = entity.type === 'ODC' ? 'OLT' : entity.type === 'ODP' ? 'ODC' : null;
    const upstream = upstreamType && meta.upstreamId ? entityById.get(upstreamType + ':' + meta.upstreamId) : undefined;
    const typeLabel =
      entity.type === 'JOINT_CLOSURE' ? 'Joint Closure' :
      entity.type === 'OTB' ? 'OTB (Distribution)' :
      entity.type === 'ROUTER' ? 'Router (NAS)' :
      entity.type === 'CUSTOMER' ? 'المشترك' : entity.type;
    const gradient = TYPE_GRADIENT[entity.type] ?? 'from-slate-500 to-slate-600';
    const coords = `${entity.latitude.toFixed(5)}, ${entity.longitude.toFixed(5)}`;

    if (entity.type === 'CUSTOMER') {
      return (
        <div className="popup-card">
          <div className={`popup-header bg-gradient-to-r ${gradient}`}>
            <span className="font-bold text-base">{entity.name || entity.username || 'المشترك'}</span>
            <p className="text-white/80 text-sm mt-0.5">
              المشترك{entity.username ? ` · ${entity.username}` : ''}
            </p>
          </div>
          <div className="popup-content space-y-1">
            {popupRow('Username', entity.username)}
            <div className="flex items-center text-sm">
              <span className="w-24 shrink-0 text-gray-500 font-medium">Status</span>
              {statusPill(entity.status)}
            </div>
            {popupRow('الباقة', entity.package)}
            {popupRow('Speed', entity.speed)}
            {popupRow('ODP', entity.odpName)}
            {popupRow('العنوان', entity.address)}
            {popupRow('الإحداثيات', coords)}
            <button
              onClick={() => onEntityClick?.(entity)}
              className="mt-2 w-full rounded bg-sky-600 text-white px-3 py-1.5 text-sm font-medium hover:bg-sky-700"
            >
              عرض التفاصيل
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="popup-card">
        <div className={`popup-header bg-gradient-to-r ${gradient}`}>
          <span className="font-bold text-base">{typeLabel}</span>
          <p className="text-white/80 text-sm mt-0.5 truncate">{entity.name}</p>
        </div>
        <div className="popup-content space-y-1">
          {entity.code && entity.code !== entity.name ? popupRow('الرمز', entity.code) : null}
          <div className="flex items-center text-sm">
            <span className="w-24 shrink-0 text-gray-500 font-medium">Status</span>
            {statusPill(entity.status)}
          </div>
          {upstream ? popupRow('Upstream', `${upstream.name} (${upstream.type})`) : null}
          {entity.type === 'OLT' || entity.type === 'ROUTER' ? popupRow('IP', String(meta.ipAddress ?? '')) : null}
          {entity.type === 'ROUTER' ? null : popupRow('الموقع', entity.address)}
          {popupRow('الإحداثيات', coords)}
          {entity.type === 'ROUTER' ? null : (
            <button
              onClick={() => onEntityClick?.(entity)}
              className="mt-2 w-full rounded bg-indigo-600 text-white px-3 py-1.5 text-sm font-medium hover:bg-indigo-700"
            >
              عرض التفاصيل
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="relative w-full h-full">
    <MapContainer
      center={mapCenter}
      zoom={mapZoom}
      zoomControl={false}
      className="w-full h-full"
      style={{ background: '#1f2937' }}
    >
      {/* Bottom-right keeps it clear of the Filter button (top-left, mobile)
          and the top toolbar shared by all map actions. */}
      <ZoomControl position="bottomright" />
      <TileLayer
        key={mapLayer}
        attribution={BASEMAPS[mapLayer].attribution}
        url={BASEMAPS[mapLayer].url}
      />

      <FlyToController location={flyToLocation} />

      {/* User GPS location marker */}
      {userLocation && (
        <Marker
          position={[userLocation.lat, userLocation.lng]}
          icon={L.divIcon({
            html: `
              <div style="position:relative;width:24px;height:24px;">
                <div style="width:24px;height:24px;background:#3b82f6;border:3px solid white;border-radius:50%;box-shadow:0 0 10px rgba(59,130,246,0.5);position:absolute;"></div>
                <div style="width:40px;height:40px;background:rgba(59,130,246,0.2);border-radius:50%;position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);animation:pinPing 2s ease-out infinite;"></div>
              </div>`,
            className: '',
            iconSize: [24, 24],
            iconAnchor: [12, 12],
            popupAnchor: [0, -14],
          })}
          interactive={false}
        />
      )}

      {/* ── Connection polylines ────────────────────────────────────────── */}
      {showConnections && connections && connections.map(conn => (
        <Polyline
          key={conn.id}
          positions={[[conn.from.lat, conn.from.lng], [conn.to.lat, conn.to.lng]]}
          pathOptions={{
            color: conn.color,
            weight: conn.derived ? 2 : Math.min(2 + conn.segmentCount * 0.3, 5),
            opacity: conn.derived ? 0.6 : 0.75,
            dashArray: conn.derived ? '2 6' : conn.segmentCount === 1 ? '6 4' : undefined,
          }}
        >
          <Popup>
            <div className="p-2 min-w-[180px] text-sm">
              <p className="font-bold text-gray-900 mb-1">{conn.derived ? `${conn.from.type} → ${conn.to.type}` : conn.cableName}</p>
              <p className="text-gray-600">{conn.from.name} → {conn.to.name}</p>
              {conn.derived ? (
                <p className="text-gray-500">ارتباط تلقائي من بيانات البنية التحتية</p>
              ) : (
                <>
                  <p className="text-gray-500">{conn.tubeCount}T × {conn.coresPerTube}C = {conn.totalCores} core</p>
                  {conn.lengthMeters > 0 && <p className="text-gray-400">≈{conn.lengthMeters}m</p>}
                  <p className="text-gray-400">{conn.segmentCount} segment(s)</p>
                </>
              )}
            </div>
          </Popup>
        </Polyline>
      ))}

      <MarkerClusterGroup
        chunkedLoading
        maxClusterRadius={50}
        spiderfyOnMaxZoom={true}
        showCoverageOnHover={false}
        iconCreateFunction={(cluster: { getChildCount(): number }) => {
          const count = cluster.getChildCount();
          let size = 'small';
          let colorClass = 'bg-blue-500';
          
          if (count > 100) {
            size = 'large';
            colorClass = 'bg-red-500';
          } else if (count > 50) {
            size = 'medium';
            colorClass = 'bg-orange-500';
          }
          
          return L.divIcon({
            html: `<div class="${colorClass} text-white rounded-full flex items-center justify-center font-bold border-2 border-white shadow-lg">${count}</div>`,
            className: `marker-cluster marker-cluster-${size}`,
            iconSize: L.point(40, 40),
          });
        }}
      >
        {filteredEntities.map(entity => (
          <Marker
            key={entity.type + ':' + entity.id}
            position={[entity.latitude, entity.longitude]}
            icon={createCustomIcon(entity.type, entity.status)}
          >
            <Popup>{renderEntityPopup(entity)}</Popup>
          </Marker>
        ))}
      </MarkerClusterGroup>
    </MapContainer>
    </div>
  );
}

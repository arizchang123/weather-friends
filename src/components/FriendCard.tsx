import { useState } from 'react';
import { MapPin } from 'lucide-react';
import { AnimatePresence } from 'motion/react';
import * as m from 'motion/react-m';
import type { FriendMember, TempUnit, WeatherSnapshot } from '../types';
import { formatGroupPeopleSummary, type CityWeatherGroup } from '../lib/cityCards';
import {
  DETAILS_COLLAPSE_TRANSITION,
  DETAILS_EXPAND_TRANSITION,
  DETAILS_INNER_COLLAPSE_TRANSITION,
  DETAILS_INNER_EXPAND_TRANSITION,
} from '../lib/motion';
import { formatLocalTime, formatRelativeTime, formatSunTime } from '../lib/time';
import { convertTemp, describeWeatherCode } from '../lib/weather';
import { WeatherGlyph } from './WeatherGlyph';

const MAX_STACK_AVATARS = 3;

interface MemberAvatarProps {
  member: FriendMember;
  variant: 'stack' | 'roster';
}

function MemberAvatar({ member, variant }: MemberAvatarProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const showPhoto = Boolean(member.photoURL && failedSrc !== member.photoURL);

  return (
    <span
      className={variant === 'stack' ? 'card-avatar card-avatar-stack-item' : 'card-avatar card-avatar-roster'}
      aria-hidden="true"
    >
      {showPhoto && member.photoURL ? (
        <img
          src={member.photoURL}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setFailedSrc(member.photoURL ?? null)}
        />
      ) : (
        member.avatarEmoji || '☀️'
      )}
    </span>
  );
}

interface FriendCardProps {
  group: CityWeatherGroup;
  weather?: WeatherSnapshot;
  unit: TempUnit;
  selfUid: string;
  isLoading: boolean;
  isSyncingSelf?: boolean;
  now: Date;
  onSetSelfCity?: () => void;
}

export function FriendCard({
  group,
  weather,
  unit,
  selfUid,
  isLoading,
  isSyncingSelf = false,
  now,
  onSetSelfCity,
}: FriendCardProps) {
  const [expanded, setExpanded] = useState(false);

  const { hasLocation, isSelfUnset, members } = group;
  const presentation = weather
    ? describeWeatherCode(weather.weatherCode, weather.isDay)
    : null;

  const theme = !hasLocation ? 'unset' : presentation ? presentation.theme : 'partly-cloudy-day';
  const localTime =
    hasLocation && weather
      ? formatLocalTime(weather.timezone, weather.utcOffsetSeconds, now)
      : '';

  const peopleSummary = formatGroupPeopleSummary(members, selfUid);
  const visibleStackMembers = members.slice(0, MAX_STACK_AVATARS);
  const overflowCount = Math.max(0, members.length - visibleStackMembers.length);

  const canExpand = hasLocation ? Boolean(weather) : !isSelfUnset && members.length > 1;
  const isExpanded = expanded && canExpand;

  const cardTitle = hasLocation
    ? group.shortCity
    : isSelfUnset
      ? 'Sync your city'
      : 'City not set';

  const cardSubtitle = hasLocation
    ? localTime || (isLoading ? 'Loading weather…' : group.city)
    : isSelfUnset
      ? isSyncingSelf
        ? 'Finding your city…'
        : 'Tap to sync your city'
      : 'Waiting for location';

  const tempRangePct = weather
    ? Math.max(
        6,
        Math.min(
          94,
          ((weather.tempC - weather.lowC) / Math.max(0.5, weather.highC - weather.lowC)) * 100,
        ),
      )
    : 50;

  const handleClick = () => {
    if (isSelfUnset && onSetSelfCity) {
      if (!isSyncingSelf) {
        onSetSelfCity();
      }
      return;
    }
    if (canExpand) {
      setExpanded((prev) => !prev);
    }
  };

  return (
    <button
      type="button"
      className="friend-card"
      data-theme={theme}
      onClick={handleClick}
      aria-expanded={canExpand ? isExpanded : undefined}
      id={`city-card-${group.id.replace(/[^a-zA-Z0-9_-]/g, '-')}`}
    >
      <div className="card-top">
        <div className="card-heading">
          <span className="card-city">{cardTitle}</span>
          <span className="card-time">{cardSubtitle}</span>
        </div>

        <div className="card-temp-wrap">
          {!hasLocation ? (
            <span className="card-temp" aria-label="No temperature yet">
              --°
            </span>
          ) : weather ? (
            <span className="card-temp">{convertTemp(weather.tempC, unit)}°</span>
          ) : isLoading ? (
            <div className="card-temp-skeleton" aria-hidden="true" />
          ) : (
            <span className="card-temp">--°</span>
          )}
        </div>
      </div>

      <div className="card-bottom">
        <div className="card-people">
          <span className="card-avatar-stack">
            {visibleStackMembers.map((member) => (
              <MemberAvatar key={member.uid} member={member} variant="stack" />
            ))}
            {overflowCount > 0 && (
              <span
                className="card-avatar card-avatar-stack-item card-avatar-overflow"
                aria-hidden="true"
              >
                +{overflowCount}
              </span>
            )}
          </span>
          <span className="card-people-names">{peopleSummary}</span>
        </div>

        <div className="card-condition">
          {hasLocation && presentation ? (
            <>
              <WeatherGlyph iconKey={presentation.iconKey} size={14} />
              <span>{presentation.label}</span>
            </>
          ) : hasLocation ? (
            <span className="card-condition-muted">{isLoading ? 'Syncing…' : '—'}</span>
          ) : (
            <>
              <MapPin size={13} aria-hidden="true" />
              <span className="card-condition-muted">
                {isSelfUnset ? (isSyncingSelf ? 'Syncing…' : 'Sync') : 'Unset'}
              </span>
            </>
          )}
        </div>
      </div>

      <AnimatePresence initial={false}>
        {isExpanded && hasLocation && weather && (
          <m.div
            key="weather-details"
            className="card-details-motion"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1, transition: DETAILS_EXPAND_TRANSITION }}
            exit={{ height: 0, opacity: 0, transition: DETAILS_COLLAPSE_TRANSITION }}
          >
            <m.div
              className="card-details-pad"
              initial={{ y: -6 }}
              animate={{ y: 0, transition: DETAILS_INNER_EXPAND_TRANSITION }}
              exit={{ y: -4, transition: DETAILS_INNER_COLLAPSE_TRANSITION }}
            >
              <div className="card-details">
                <div className="card-metrics">
                  <div className="detail-item">
                    <span className="detail-label">High / Low</span>
                    <div
                      className="detail-range-row"
                      aria-label={`Low ${convertTemp(weather.lowC, unit)} degrees, high ${convertTemp(weather.highC, unit)} degrees`}
                    >
                      <span className="detail-range-low">{convertTemp(weather.lowC, unit)}°</span>
                      <div className="detail-range-track" aria-hidden="true">
                        <div className="detail-range-fill" />
                        <div className="detail-range-dot" style={{ left: `${tempRangePct}%` }} />
                      </div>
                      <span className="detail-range-high">{convertTemp(weather.highC, unit)}°</span>
                    </div>
                  </div>

                  <div className="detail-item detail-item-center">
                    <span className="detail-label">Feels like</span>
                    <span className="detail-value">{convertTemp(weather.apparentTempC, unit)}°</span>
                  </div>

                  <div className="detail-item detail-item-end">
                    <span className="detail-label">Sun</span>
                    <span className="detail-value">
                      {formatSunTime(weather.sunriseIso)} · {formatSunTime(weather.sunsetIso)}
                    </span>
                  </div>
                </div>

                <div className="card-roster">
                  <span className="detail-label">
                    {members.length === 1
                      ? 'Last updated'
                      : `In ${group.shortCity} · ${members.length}`}
                  </span>
                  <div className="card-roster-list">
                    {members.map((member) => {
                      const isSelf = member.uid === selfUid;
                      return (
                        <div key={member.uid} className="card-roster-row">
                          <div className="card-roster-person">
                            <MemberAvatar member={member} variant="roster" />
                            <span className="card-roster-name">{member.displayName}</span>
                            {isSelf && member.displayName.trim().toLowerCase() !== 'you' && (
                              <span className="you-tag">You</span>
                            )}
                          </div>
                          <span className="card-roster-updated">
                            {formatRelativeTime(member.updatedAtMs, now.getTime())}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </m.div>
          </m.div>
        )}

        {isExpanded && !hasLocation && !isSelfUnset && (
          <m.div
            key="unset-details"
            className="card-details-motion"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1, transition: DETAILS_EXPAND_TRANSITION }}
            exit={{ height: 0, opacity: 0, transition: DETAILS_COLLAPSE_TRANSITION }}
          >
            <m.div
              className="card-details-pad"
              initial={{ y: -6 }}
              animate={{ y: 0, transition: DETAILS_INNER_EXPAND_TRANSITION }}
              exit={{ y: -4, transition: DETAILS_INNER_COLLAPSE_TRANSITION }}
            >
              <div className="card-details">
                <div className="card-roster card-roster-standalone">
                  <span className="detail-label">Waiting for location · {members.length}</span>
                  <div className="card-roster-list">
                    {members.map((member) => (
                      <div key={member.uid} className="card-roster-row">
                        <div className="card-roster-person">
                          <MemberAvatar member={member} variant="roster" />
                          <span className="card-roster-name">{member.displayName}</span>
                        </div>
                        <span className="card-roster-updated">Not set</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </m.div>
          </m.div>
        )}
      </AnimatePresence>
    </button>
  );
}

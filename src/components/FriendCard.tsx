import { useState } from 'react';
import { MapPin } from 'lucide-react';
import type { FriendMember, TempUnit, WeatherSnapshot } from '../types';
import { formatCoarseCoords } from '../lib/geo';
import { formatLocalTime, formatRelativeTime, formatSunTime } from '../lib/time';
import { convertTemp, describeWeatherCode } from '../lib/weather';
import { WeatherGlyph } from './WeatherGlyph';

interface FriendCardProps {
  member: FriendMember;
  weather?: WeatherSnapshot;
  unit: TempUnit;
  isSelf: boolean;
  isLoading: boolean;
  now: Date;
  onSetSelfCity?: () => void;
}

export function FriendCard({
  member,
  weather,
  unit,
  isSelf,
  isLoading,
  now,
  onSetSelfCity,
}: FriendCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [photoFailed, setPhotoFailed] = useState(false);

  const hasLocation = member.locationSource !== 'unset' && Boolean(member.city);
  const presentation = weather
    ? describeWeatherCode(weather.weatherCode, weather.isDay)
    : null;

  const theme = !hasLocation ? 'unset' : presentation ? presentation.theme : 'partly-cloudy-day';
  const localTime =
    hasLocation && weather
      ? formatLocalTime(weather.timezone, weather.utcOffsetSeconds, now)
      : '';
  const updatedText = formatRelativeTime(member.updatedAtMs, now.getTime());

  const handleClick = () => {
    if (!hasLocation && isSelf && onSetSelfCity) {
      onSetSelfCity();
      return;
    }
    if (hasLocation) {
      setExpanded((prev) => !prev);
    }
  };

  return (
    <button
      type="button"
      className="friend-card"
      data-theme={theme}
      onClick={handleClick}
      aria-expanded={hasLocation ? expanded : undefined}
      id={`friend-card-${member.uid}`}
    >
      <div className="card-main">
        <div className="card-left">
          <div className="card-person">
            <span className="card-avatar" aria-hidden="true">
              {member.photoURL && !photoFailed ? (
                <img
                  src={member.photoURL}
                  alt=""
                  referrerPolicy="no-referrer"
                  onError={() => setPhotoFailed(true)}
                />
              ) : (
                member.avatarEmoji || '☀️'
              )}
            </span>
            <div className="card-name-group">
              <div className="card-name-row">
                <span className="card-name">{member.displayName}</span>
                {isSelf && member.displayName.trim().toLowerCase() !== 'you' && (
                  <span className="you-tag">You</span>
                )}
              </div>
              <div className="card-location">
                {hasLocation ? (
                  <>
                    <span>{member.city}</span>
                    {localTime && (
                      <>
                        <span className="card-meta-sep">·</span>
                        <span className="card-time">{localTime}</span>
                      </>
                    )}
                  </>
                ) : (
                  <span>{isSelf ? 'Tap to set your city' : 'City not set yet'}</span>
                )}
              </div>
            </div>
          </div>

          <div className="card-meta">
            {hasLocation && presentation ? (
              <>
                <WeatherGlyph iconKey={presentation.iconKey} size={14} />
                <span>{presentation.label}</span>
                <span className="card-meta-sep">·</span>
                <span className="card-updated">{updatedText}</span>
              </>
            ) : hasLocation ? (
              <span className="card-updated">
                {isLoading ? 'Loading weather…' : `Updated ${updatedText}`}
              </span>
            ) : (
              <>
                <MapPin size={13} aria-hidden="true" />
                <span className="card-updated">Waiting for check-in</span>
              </>
            )}
          </div>
        </div>

        <div className="card-right">
          {!hasLocation ? (
            <span className="card-temp" aria-label="No temperature yet">
              --°
            </span>
          ) : weather ? (
            <>
              <span className="card-temp">{convertTemp(weather.tempC, unit)}°</span>
              <div className="card-hl" aria-label="Today's high and low">
                <span>H:{convertTemp(weather.highC, unit)}°</span>
                <span>L:{convertTemp(weather.lowC, unit)}°</span>
              </div>
            </>
          ) : isLoading ? (
            <div className="card-temp-skeleton" aria-hidden="true" />
          ) : (
            <span className="card-temp">--°</span>
          )}
        </div>
      </div>

      {expanded && hasLocation && weather && (
        <div className="card-details">
          <div className="detail-item">
            <span className="detail-label">Feels like</span>
            <span className="detail-value">{convertTemp(weather.apparentTempC, unit)}°</span>
          </div>
          <div className="detail-item">
            <span className="detail-label">Sun</span>
            <span className="detail-value">
              {formatSunTime(weather.sunriseIso)} / {formatSunTime(weather.sunsetIso)}
            </span>
          </div>
          <div className="detail-item">
            <span className="detail-label">~11 km grid</span>
            <span className="detail-value">{formatCoarseCoords(member.lat, member.lon)}</span>
          </div>
        </div>
      )}
    </button>
  );
}

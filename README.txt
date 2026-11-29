UniBus — selected vehicle + all matching live buses fix

Files included
--------------
components/LiveETA.tsx
app/api/eta/route.ts

What this fixes
---------------
1. The selected vehicle remains highlighted.
2. Other ETA-valid buses on the same operator and route are shown separately.
3. A brief missing observation no longer freezes the complete old ETA response.
   Only the selected vehicle's last verified ETA is retained during the grace period;
   fresh peer buses and timetable departures continue updating.
4. DirectionRef and DestinationName are no longer used as unreliable hard filters
   between buses on the same route. Route position remains the safety check.
5. The route timetable remains visible and independent of the selected vehicle.
6. The selected vehicle is no longer duplicated in the "Other live buses" list.

Safe installation
-----------------
Run from E:\unibus-clean in PowerShell:

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backup = ".\backups\live-eta-all-buses-$stamp"
New-Item -ItemType Directory -Force "$backup\components" | Out-Null
New-Item -ItemType Directory -Force "$backup\app\api\eta" | Out-Null
Copy-Item ".\components\LiveETA.tsx" "$backup\components\LiveETA.tsx"
Copy-Item ".\app\api\eta\route.ts" "$backup\app\api\eta\route.ts"

Extract this ZIP and copy the two included files into E:\unibus-clean,
preserving their folders.

Then restart:
Ctrl+C
npm run dev

API verification
----------------
Select a bus in the app, then copy the request parameters from the browser
Network panel or use the debug=1 ETA endpoint. In the JSON response check:

live.busCount
live.buses
scheduled.departures
debug.matchingServiceBusCount
debug.matchingEtaCount

Important accuracy rule
-----------------------
The map can show every active vehicle in a service group. The ETA panel should
show only vehicles for which the selected boarding stop is still ahead in the
current trip and before the vehicle's destination. A vehicle that is geographically
nearby but has already passed the stop must not be presented as an arriving bus.

# Surrey Route Data Structure

This folder stores generated route data for the UniBus UK Surrey expansion.

Current purpose:

- Keep Route 1 as the stable MVP.
- Prepare every Surrey route as a structured JSON file.
- Later fill each route file using official Stagecoach/BODS/NaPTAN data.
- Avoid hard-coding route data directly into React components.

Data flow:

Stagecoach / BODS route data
→ route number and operator
→ ATCO stop codes
→ NaPTAN stop coordinates
→ generated UniBus route JSON
→ route selector / map / timetable / ETA features

Manual Google Maps checking should only be used for verification, not primary data entry.

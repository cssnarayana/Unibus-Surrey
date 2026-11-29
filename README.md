
# UniBus | Public Transport Intelligence & Decision Support

> Award-winning MSc research project — University of Surrey, 2026.

![Research](https://img.shields.io/badge/Research-Intelligent%20Transport%20Systems-blue)
![University](https://img.shields.io/badge/University-Surrey-gold)
![Dissertation](https://img.shields.io/badge/Dissertation-82%25-success)
![Award](https://img.shields.io/badge/Award-Best%20Dissertation-gold)
![Python](https://img.shields.io/badge/Python-Research-blue)
![TypeScript](https://img.shields.io/badge/TypeScript-Application-blue)
![Next.js](https://img.shields.io/badge/Next.js-Framework-black)

## Academic Recognition

| Achievement | Result |
|---|---|
| University | University of Surrey |
| Programme | MSc Business Analytics |
| Degree Classification | Distinction |
| Overall Aggregate | 72.83% |
| Dissertation | 82% |
| Written Dissertation | 81% |
| Viva Examination | 84% |
| Academic Award | Surrey Business School — Award for Best Dissertation 2025/26 |

## Overview

UniBus is a research-driven intelligent public transport platform designed to improve the reliability, accessibility and interpretability of real-time bus information across multi-operator transport networks.

Developed as part of an MSc Business Analytics dissertation at the University of Surrey, the project integrates predictive analytics, real-time vehicle observations, transport network modelling and passenger decision support into a unified application.

The research bridges the gap between empirical transport analytics and practical passenger-facing mobility systems.


## Application Showcase

UniBus translates empirical transport research and predictive analytics into a functional, mobile-first passenger decision-support application.

### Welcome to UniBus

<p align="center">
  <img src="docs/screenshots/welcome.png" width="550" alt="UniBus welcome screen">
</p>

### Passenger Application

<p align="center">
  <img src="docs/screenshots/live-map.png" width="30%" alt="Multi-operator live bus tracking">
  <img src="docs/screenshots/journey-planner.png" width="30%" alt="Journey and fare planner">
  <img src="docs/screenshots/assistant.png" width="30%" alt="UniBus conversational assistant">
</p>

- **Live Tracking:** Real-time vehicle monitoring across multiple bus operators.
- **Journey Planning:** Integrated route, timetable and fare information.
- **UniBus Assistant:** Conversational passenger information interface.

Screenshots captured from the running research prototype on 29 November 2026.

### Predictive ETA and Passenger Catchability

UniBus combines predicted bus arrivals, passenger location,
walking time and safety buffers to recommend when passengers
should leave and which boarding stop they should use.

<p align="center">
  <img src="docs/screenshots/predictive-catchability.png" width="400" alt="UniBus predictive ETA and passenger catchability">
</p>

*Demonstration using a simulated passenger location in Guildford
and live vehicle data.*

## Research Motivation

Public transport passengers frequently experience discrepancies between advertised arrival times and actual vehicle arrivals.

Existing passenger information systems may provide limited visibility into service reliability, prediction uncertainty and whether a passenger can realistically reach a boarding stop before a vehicle arrives.

UniBus investigates these challenges within Surrey's multi-operator bus network.

## Research Objective

To investigate how real-time vehicle observations, timetable information and predictive modelling can be integrated to improve bus arrival estimation, transport reliability assessment and passenger decision-making.

## Research Dataset

| Parameter | Description |
|---|---|
| Vehicle Observations | 5,195,319 |
| Observation Period | 28 days |
| Geographic Scope | Surrey, United Kingdom |
| Primary Data Source | Bus Open Data Service (BODS) |
| Vehicle Data Standard | SIRI-VM |
| Supporting Data | Timetables, stops, routes, weather and geospatial information |
| Network Scope | Multi-operator bus services |

## Research Contributions

- Large-scale processing of real-time bus vehicle observations.
- Reconstruction of vehicle movements and stop arrival events.
- Multi-operator transport network integration.
- Empirical assessment of transport service reliability.
- Investigation of delay propagation and punctuality.
- Predictive estimated time of arrival (ETA) modelling.
- Integration of passenger walking time into bus catchability decisions.
- Translation of analytical research into a functional passenger-facing application.
- Implementation of reproducibility, validation and software testing mechanisms.

## System Architecture

```mermaid
flowchart TD
    A[BODS Live Vehicle Observations] --> E[Data Processing and Integration]
    B[Timetables and Route Data] --> E
    C[Weather Observations] --> E
    D[Geospatial Stop Data] --> E

    E --> F[Journey Reconstruction]
    F --> G[Transport Reliability Analysis]
    F --> H[Predictive ETA Modelling]

    G --> I[Decision Support Engine]
    H --> I

    J[Passenger Location and Walking Time] --> I

    I --> K[UniBus Application]

    K --> L[Live Bus Tracking]
    K --> M[Intelligent Journey Planning]
    K --> N[Smart Departures]
    K --> O[Passenger Catchability]
    K --> P[Fare Estimation]
```

## Predictive Analytics

The research implementation includes an ETA prediction model referred to as Model C.

The repository contains the model artifact, runtime integration, analytical scripts and validation mechanisms supporting its implementation.

The wider research pipeline addresses:

- Vehicle journey matching
- Stop arrival reconstruction
- Spatial calibration
- Delay propagation
- Weather data integration
- Reliability measurement
- Punctuality sensitivity analysis
- Journey recovery analysis
- Model validation and runtime parity

### Experimental Results — Model C

Model C was evaluated on a sealed chronological holdout
(16–22 August 2026), comprising 705,649 eligible
future-target predictions across 16,033 journeys.

| Metric | B0 Timetable | B1 Persistence | Model C |
|---|---:|---:|---:|
| MAE (min) | 2.333 | 1.882 | **1.327** |
| RMSE (min) | 3.373 | 2.847 | **2.100** |
| P90 AE (min) | 5.429 | 4.373 | **3.008** |
| Within 3 min | 72.97% | 80.58% | **89.95%** |
| Within 5 min | 88.07% | 92.45% | **96.91%** |

#### Key Findings

- 29.458% reduction in MAE relative to live-delay persistence.
- 43.113% reduction in MAE relative to timetable prediction.
- 34-feature predictive model.
- Journey-cluster bootstrap 95% MAE confidence interval:
  1.313–1.342 minutes.
- Point-in-time feature construction and chronological
  holdout evaluation to prevent future-data leakage.

Source: MSc dissertation, University of Surrey, 2026.

## Application Features

| Feature | Description |
|---|---|
| Live Bus Tracking | Real-time vehicle visibility across multiple operators |
| Predictive ETA | Model-supported bus arrival estimation |
| Smart Departures | Passenger-aware departure recommendations |
| Journey Planning | Integrated transport network journey search |
| Catchability | Assessment of whether passengers can reach a bus in time |
| Fare Estimation | Integrated fare information and journey cost estimation |
| Nearby Stops | Location-aware boarding stop identification |
| Timetables | Service schedules and departure information |
| Get Off Alerts | Passenger destination reminders |
| Reliability Analytics | Research-based transport performance assessment |

## Technology Stack

### Research and Analytics

- Python
- JavaScript
- Statistical and predictive modelling
- Geospatial data processing
- Transport reliability analytics

### Application Engineering

- Next.js
- React
- TypeScript
- Node.js
- Leaflet
- REST APIs
- Progressive Web Application architecture

### External Data and Services

- UK Bus Open Data Service
- SIRI-VM vehicle monitoring
- GTFS transport data
- OpenRouteService
- Weather data services

## Repository Structure

```text
UniBus/
├── app/             # Application pages and API endpoints
├── components/      # Passenger-facing interface components
├── data/runtime/    # Runtime datasets and model artifacts
├── docs/            # Architecture and technical documentation
├── hooks/           # Application state and location hooks
├── lib/             # Analytics, prediction and transport engines
├── public/          # Public application resources
├── reports/         # Technical validation reports
├── scripts/         # Data engineering and research validation
├── .env.example     # Environment configuration template
└── package.json     # Application dependencies
```

## Installation

### Clone the repository

```bash
git clone https://github.com/cssnarayana/Unibus-Surrey.git
cd Unibus-Surrey
```

### Install dependencies

```bash
npm ci
```

### Configure environment variables

Create a local `.env.local` file using `.env.example` as a template.

```env
BODS_API_KEY=""
ORS_API_KEY=""
WEATHER_API_KEY=""
GROQ_API_KEY=""
```

Supply your own credentials for the relevant external services.

### Run the application

```bash
npm run dev
```

Open http://localhost:3000.

## Reproducibility and Validation

The repository includes research scripts, model artifacts, runtime datasets, technical certification reports and automated validation scripts.

Raw historical observations and private academic documents are not included in the public release.

Full reproduction of the original empirical study may require additional historical datasets, external data access and configuration.

## Research Limitations

- Dependence on the availability and quality of external transport feeds.
- Irregular vehicle location update frequencies.
- Variability in operator data completeness.
- Uncertainty in real-time arrival estimation.
- Geographic limitations of the original research dataset.
- Further validation required before large-scale operational deployment.

UniBus is a research prototype rather than a certified production transport information service.

## Future Research Directions

- Spatiotemporal machine learning for transport prediction.
- Physics-informed mobility modelling.
- Probabilistic ETA prediction and uncertainty quantification.
- Graph-based transport network modelling.
- Network-wide delay propagation forecasting.
- Real-time transport digital twins.
- Transfer-aware passenger optimisation.
- Generalisation across cities and transport operators.
- Scalable intelligent mobility decision-support systems.

## Data and Usage

External datasets and services remain subject to their respective provider terms and licensing requirements.

API credentials and private academic materials are excluded from this repository.

No general open-source licence has been granted at this stage.

## Author

**Narayana Chavan Srinivas Sriman**

MSc Business Analytics (Distinction)

University of Surrey, United Kingdom

Surrey Business School — Award for Best Dissertation, 2025/26

Research interests: Artificial Intelligence, Machine Learning, Intelligent Transport Systems, Predictive Analytics, Operations Research and Mobility Intelligence.

## Acknowledgements

University of Surrey

Surrey Business School

Dissertation Supervisor: Dr Vikas Grover

Department for Transport — Bus Open Data Service

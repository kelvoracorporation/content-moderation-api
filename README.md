# Content Moderation API

![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)
![Node.js](https://img.shields.io/badge/Node.js-%3E%3D18.0.0-green)
![Languages](https://img.shields.io/badge/Languages-JavaScript%20%7C%20HTML5%20%7C%20CSS3-lightgrey)
![Status](https://img.shields.io/badge/Status-Production%20Ready-brightgreen)

A high-performance, privacy-first content moderation API designed to assist developers in building safer platforms, enforcing workplace compliance, and protecting users. This system utilizes local, quantized Vision Transformers to analyze media without transmitting sensitive data to third-party servers.

---

## Compliance and Ethical Use Notice

This repository contains software code exclusively for educational, developmental, and content moderation purposes. It does not contain, link to, or promote any sexually explicit, illegal, or non-consensual imagery. This tool is intended solely for developers building content filtering, platform moderation, or compliance systems. Misuse of this software for harassment, illegal activities, or any violation of local and international laws is strictly prohibited and constitutes a breach of the MIT License.

---

## Key Features

- **Absolute Privacy:** All image processing occurs locally within the runtime environment. No image data is transmitted to external APIs or retained on disk.
- **High-Performance Architecture:** Utilizes an optimized ONNX runtime with a configurable multi-slot processing pool for parallel execution.
- **Comprehensive Auditing:** Generates detailed classification reports in structured JSON or plain-text formats, suitable for compliance logging.
- **RESTful Design:** Provides straightforward, language-agnostic HTTP endpoints for seamless integration into existing web or mobile applications.
- **Containerized Deployment:** Fully supported Docker configuration for predictable, isolated, and scalable self-hosting.

---

## Technology Stack

- **Backend:** Node.js, Express.js
- **Machine Learning:** @huggingface/transformers, ONNX Runtime Web
- **Frontend:** Vanilla JavaScript (ES6 Modules), HTML5, CSS3
- **Model:** AdamCodd/vit-base-nsfw-detector (Quantized Vision Transformer)
- **Concurrency:** p-queue for intelligent job routing and workload distribution

---

## System Architecture

The application employs a decoupled, slot-based architecture to maximize hardware utilization:
1. **Model Pool:** On startup, the system provisions a configurable number of model instances (slots) based on available system memory.
2. **Job Queue:** Incoming classification requests are placed into a managed queue.
3. **Smart Router:** The queue dynamically assigns tasks to the least-utilized available slot, enabling true parallel processing without memory exhaustion.

---

## Quick Start Guide

### Prerequisites
- Node.js (version 18.0.0 or higher)
- npm or yarn

### 1. Clone the Repository
   ```bash           
git clone https://github.com/kelvoracorporation/content-moderation-api.git
cd content-moderation-api
```

### 2. Install Dependencies and running
```bash
npm install
```
```
mkdir -p models/AdamCodd--vit-base-nsfw-detector/onnx
curl -L -o models/AdamCodd--vit-base-nsfw-detector/config.json https://huggingface.co/AdamCodd/vit-base-nsfw-detector/resolve/main/config.json
curl -L -o models/AdamCodd--vit-base-nsfw-detector/preprocessor_config.json https://huggingface.co/AdamCodd/vit-base-nsfw-detector/resolve/main/preprocessor_config.json
curl -L -o models/AdamCodd--vit-base-nsfw-detector/onnx/model.onnx https://huggingface.co/AdamCodd/vit-base-nsfw-detector/resolve/main/onnx/model.onnx
```
```
# Start with default configuration (1 processing slot)
npm start

# Start with multiple processing slots for parallel execution (requires additional RAM)
# Example for Linux/macOS:
MODEL_SLOTS=2 npm start

# Example for Windows PowerShell:
$env:MODEL_SLOTS=2; npm start
```
Contributing and Support
This is an open-source initiative maintained by the community.
Issue Reporting: Please utilize the GitHub Issues tab for bug reports or feature requests.
Contributions: Pull requests are welcome. Ensure all code adheres to the existing formatting standards.
Project Support: If this tool provides value to your organization, consider supporting ongoing development via GitHub Sponsors or Ko-fi (links available in the repository settings).
License
This project is distributed under the terms of the MIT License. Refer to the LICENSE file in the root directory for complete legal terms. By utilizing this software, you explicitly agree to employ it responsibly and in strict compliance with all applicable digital content moderation laws.



import urllib.request
import urllib.error
import json
import os
import time

# Start timing
start_time = time.perf_counter()

# Request data
data = {
    "head_lat_long": "40.0500,-83.0200",
    "tail_lat_long": "39.9900,-83.0200",
    "roadwork_details": "Emergency water main repair; two right lanes closed. Expected duration 32 hours.",
    "api_key": os.getenv("AZURE_MAPS_KEY", ""),
    "start_time": "2026-04-05T10:00:00Z",
    "end_time": "2026-04-06T08:00:00Z",
    "closure_head_latlong": "40.0150,-83.0200",
    "closure_tail_latlong": "40.0135,-83.0200"
}

body = str.encode(json.dumps(data))

url = 'https://impact-predictor-pro-aiv3.eastus2.inference.ml.azure.com/score'

# Use environment variable for API key

# Use environment variable for API key or token

# Use an environment variable for the Azure ML inference key.
Api_key = os.getenv("AZURE_ML_INFERENCE_KEY", "")
if not Api_key:
    raise Exception("A key should be provided to invoke the endpoint.")

# For Azure ML endpoints, use 'Authorization: Bearer <token or key>'
headers = {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    'Authorization': f'Bearer {Api_key}'
}

req = urllib.request.Request(url, body, headers)

try:
    response = urllib.request.urlopen(req)
    result = response.read()
    # Decode bytes to string if needed
    if isinstance(result, bytes):
        result = result.decode('utf-8')
    try:
        parsed = json.loads(result)
        print(json.dumps(parsed, indent=2))
    except Exception:
        print(result)
except urllib.error.HTTPError as error:
    print("The request failed with status code: " + str(error.code))
    print(error.info())
    print(error.read().decode("utf8", 'ignore'))

# End timing and print elapsed time
end_time = time.perf_counter()
elapsed = end_time - start_time
print(f"\nScript elapsed time: {elapsed:.3f} seconds")

import os
import sys

# Simulation of what image.py does
current_dir = r"c:\Users\dkhil\deepfake\pipeline_one\backend\routers"
pipeline_two_path = os.path.abspath(os.path.join(current_dir, "../../../pipeline_two"))
print(f"Pipeline Two Path: {pipeline_two_path}")
print(f"Exists: {os.path.exists(pipeline_two_path)}")

# Add to sys.path
if pipeline_two_path not in sys.path:
    sys.path.append(pipeline_two_path)

try:
    import fft_detector
    print("fft_detector imported successfully!")
except ImportError as e:
    print(f"Failed to import fft_detector: {e}")

# Try adding the specific folder
analyze_path = os.path.join(pipeline_two_path, "Backend", "analyze_images")
print(f"Analyze Path: {analyze_path}")
print(f"Exists: {os.path.exists(analyze_path)}")

if analyze_path not in sys.path:
    sys.path.append(analyze_path)

try:
    import fft_detector
    print("fft_detector imported successfully after adding subfolder!")
except ImportError as e:
    print(f"Failed to import fft_detector even after adding subfolder: {e}")

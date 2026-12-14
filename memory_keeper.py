import json
import os
from datetime import datetime

# Configuration: Path to the history file
# By default, it looks for 'task_history.json' in the directory where the script is executed
# or it can be configured to look in the script's directory.
HISTORY_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'task_history.json')

def _load_history():
    """
    Private helper to load the task history from the JSON file.
    Handles file not found and corrupted JSON.
    """
    if not os.path.exists(HISTORY_FILE):
        return []
    
    try:
        with open(HISTORY_FILE, 'r', encoding='utf-8') as f:
            return json.load(f)
    except json.JSONDecodeError:
        print(f"Warning: {HISTORY_FILE} is corrupted. Starting with an empty history list.")
        return []
    except Exception as e:
        print(f"Unexpected error reading {HISTORY_FILE}: {e}")
        return []

def _save_history(history):
    """
    Private helper to save the history data to the JSON file.
    """
    try:
        with open(HISTORY_FILE, 'w', encoding='utf-8') as f:
            json.dump(history, f, indent=4, ensure_ascii=False)
    except Exception as e:
        print(f"Error saving history to {HISTORY_FILE}: {e}")
        return False
    return True

def add_record(task_id, description, result, context_summary=None):
    """
    Adds a new task record to the task_history.json file.
    
    Args:
        task_id (str/int): Unique identifier for the task.
        description (str): Short description of the task.
        result (str): The outcome/result of the task.
        context_summary (str, optional): Additional context or summary related to the task.
    """
    history = _load_history()
    
    new_record = {
        "task_id": task_id,
        "timestamp": datetime.now().isoformat(),
        "description": description,
        "result": result,
        "context_summary": context_summary
    }
    
    history.append(new_record)
    
    if _save_history(history):
        print(f"Successfully added record for task ID: {task_id}")
        return True
    else:
        print(f"Failed to add record for task ID: {task_id}")
        return False

def get_history(task_id=None):
    """
    Reads the task history.
    
    Args:
        task_id (str/int, optional): If provided, returns only the records for this task.
                                 Otherwise, returns all records.
    
    Returns:
        list: A list of task records (dictionaries).
    """
    history = _load_history()
    
    if task_id is not None:
        # Filter records matching the task_id (handling potential type mismatch by converting to string)
        return [record for record in history if str(record.get('task_id')) == str(task_id)]
    
    return history

if __name__ == "__main__":
    # Simple example usage for testing
    print(f"History file location: {HISTORY_FILE}")
    
    # Test adding a record
    add_record("TEST-001", "Initial testing", "Success", "Tested basic functionality")
    
    # Test getting all history
    print("\n--- All History ---")
    print(get_history())
    
    # Test getting specific task history
    print("\n--- History for TEST-001 ---")
    print(get_history("TEST-001"))
